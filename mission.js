import { bindMorseKey, createKeySender, startKeyTone, stopKeyTone } from "./live-key.js";
import { createMorseTimeline } from "./live-timeline.js";
import { createSignalPlayer, pulsePlan } from "./live-signal-audio.js";
import { MORSE } from "./morse-alphabet.js";

const $ = (selector) => document.querySelector(selector);
const socket = window.io();
const sendKey = createKeySender(socket, "mission:key");
const entry = $("#mission-entry");
const keyButton = $("#key");
const board = $("#mission-map");
const chart = board.parentElement;
const pathCanvas = $("#mission-path");
const dock = $("#mission-dock");
const notebook = $("#mission-notebook");
const guide = $("#mission-guide");
const coordinateToggle = $("#mission-coordinates");
const stages = [...$("#mission-steps").children];
const trace = createMorseTimeline($("#mission-timeline"), "Le signal arrive ici.");
const name = $("#mission-name");
name.value = localStorage.getItem("morse-live-callsign") || "";
const audioSettings = {
  tone: Number(localStorage.getItem("morse-live-tone")) || 600,
  volume: Number(localStorage.getItem("morse-live-volume") ?? 35)
};
const mapRows = "ABCDEF";
const cells = new Map();
let missionId = new URLSearchParams(location.hash.slice(1)).get("mission");
let mission = null;
let audio;
let sidetone;
let remoteVoice;
let remoteOrigin;
let pulses = [];
let clockTimer;
let playing = false;
let playback;
let selectedCoordinate = null;
let submitting = false;
let newMarker = null;
let markerTimer;
let coordinatesVisible = null;

const player = createSignalPlayer(getAudio, () => audioSettings);

function getAudio() {
  audio ??= new AudioContext();
  return audio;
}

for (const letter of mapRows) {
  for (let column = 0; column < 6; column += 1) {
    const coordinate = `${letter}${column + 1}`;
    const cell = document.createElement("button");
    const icon = document.createElement("span");
    icon.className = "mission-marker";
    icon.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.className = "mission-coordinate";
    text.textContent = coordinate;
    cell.className = "mission-cell";
    cell.type = "button";
    cell.dataset.coordinate = coordinate;
    cell.append(icon, text);
    cell.addEventListener("click", (event) => {
      if (cell.getAttribute("aria-disabled") === "true" || submitting) return;
      selectedCoordinate = coordinate;
      renderMap();
      if (event.detail === 0) $("#mission-confirm").focus({ preventScroll: true });
    });
    cells.set(coordinate, { cell, icon });
    board.append(cell);
  }
}
new ResizeObserver(drawPath).observe(chart);
new ResizeObserver(() => {
  document.body.style.setProperty("--mission-dock-height", `${dock.offsetHeight}px`);
}).observe(dock);

function stopPlayback() {
  player.stop();
  playing = false;
  playback = null;
  updateReplay();
}

function stopTones() {
  stopPlayback();
  stopKeyTone(sidetone);
  sidetone = null;
  stopKeyTone(remoteVoice);
  remoteVoice = null;
  remoteOrigin = null;
}

const key = bindMorseKey(keyButton, {
  onPress() {
    sendKey(1);
    const context = getAudio();
    if (context.state !== "running") context.resume().catch(() => {});
    sidetone = startKeyTone(context, audioSettings);
  },
  onRelease(send) {
    if (send) sendKey(0);
    stopKeyTone(sidetone);
    sidetone = null;
  }
});

function updateReplay() {
  const replay = $("#mission-replay");
  replay.disabled = !pulses.length;
  replay.textContent = playing ? "Arrêter la réécoute" : "Réécouter";
}

function clearSignal() {
  stopTones();
  pulses = [];
  trace.reset();
  $("#mission-decoded").value = "";
  $("#mission-send-progress").textContent = "";
  updateReplay();
}

function renderEntry() {
  $("#mission-enter").textContent = missionId ? "Rejoindre la mission" : "Créer une mission";
  $("#mission-enter").disabled = !socket.connected;
  $("#mission-assist-choice").hidden = Boolean(missionId);
  $("#mission-new").hidden = !missionId;
}

function showError(message) {
  $("#mission-error").textContent = message;
  $("#mission-error").hidden = !message;
}

function setRoom(id) {
  missionId = id;
  const url = new URL(location.href);
  url.hash = id ? new URLSearchParams({ mission: id }).toString() : "";
  history.replaceState(null, "", url);
}

function seat() {
  return missionId && sessionStorage.getItem(`morse-seat-${missionId}`);
}

function showJoined(id, token) {
  setRoom(id);
  sessionStorage.setItem(`morse-seat-${id}`, token);
  entry.hidden = true;
  $("#mission-session").hidden = false;
  $("#mission-link").value = location.href;
  showError("");
}

function showEntry(message) {
  if (missionId) sessionStorage.removeItem(`morse-seat-${missionId}`);
  setRoom(null);
  mission = null;
  selectedCoordinate = null;
  submitting = false;
  newMarker = null;
  coordinatesVisible = null;
  notebook.close();
  guide.close();
  entry.hidden = false;
  $("#mission-session").hidden = true;
  clearSignal();
  showError(message);
  renderEntry();
  render();
}

function renderMap() {
  const found = mission?.found ?? [];
  const canGuess = mission?.role === "navigation" && mission.phase === "active" && mission.radioReady;
  const showCoordinates = coordinatesVisible ?? mission?.assisted ?? true;
  chart.toggleAttribute("data-coordinates", showCoordinates);
  coordinateToggle.setAttribute("aria-pressed", String(showCoordinates));
  for (const [coordinate, { cell, icon }] of cells) {
    const marker = found.indexOf(coordinate);
    const passage = mission?.passage === coordinate;
    const chest = marker === 4;
    const wrong = mission?.wrong.includes(coordinate) ?? false;
    const disabled = !canGuess || marker !== -1 || passage || wrong;
    cell.toggleAttribute("data-passage", passage);
    cell.toggleAttribute("data-found", marker !== -1);
    cell.toggleAttribute("data-chest", chest);
    cell.toggleAttribute("data-new", coordinate === newMarker);
    cell.toggleAttribute("data-wrong", wrong);
    cell.setAttribute("aria-pressed", String(coordinate === selectedCoordinate));
    cell.setAttribute("aria-disabled", String(disabled));
    cell.tabIndex = disabled ? -1 : 0;
    cell.setAttribute("aria-label", marker !== -1 ? `${coordinate}, balise ${marker + 1} · ${mission.trail[marker].name}`
      : `${coordinate}${passage ? ", point de passage" : wrong ? ", piste écartée" : ""}`);
    icon.textContent = chest ? "✦" : marker !== -1 ? String(marker + 1) : passage ? "◆" : wrong ? "×" : "";
  }
  chart.toggleAttribute("data-ready", Boolean(canGuess));
  $("#mission-choose").hidden = !canGuess;
  const confirm = $("#mission-confirm");
  confirm.disabled = !canGuess || !selectedCoordinate || submitting;
  confirm.textContent = selectedCoordinate ? `Valider ${selectedCoordinate}` : "Valider le repère";
  $("#mission-map-feedback").textContent = selectedCoordinate ? `Repère choisi · ${selectedCoordinate}`
    : mission?.wrong.length ? "Cette piste est écartée. Choisissez un autre repère."
      : "Choisissez un repère puis validez-le.";
  drawPath();
}

function drawPath() {
  const context = pathCanvas.getContext("2d");
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  if (!context || !width || !height) return;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  pathCanvas.width = Math.round(width * density);
  pathCanvas.height = Math.round(height * density);
  context.scale(density, density);
  const found = [...(mission?.found ?? [])];
  if (mission?.passage && found.length >= 3) found.splice(3, 0, mission.passage);
  if (found.length < 2) return;
  const origin = pathCanvas.getBoundingClientRect();
  context.beginPath();
  for (const [index, coordinate] of found.entries()) {
    const marker = cells.get(coordinate).icon.getBoundingClientRect();
    const x = marker.left + marker.width / 2 - origin.left;
    const y = marker.top + marker.height / 2 - origin.top;
    if (index) context.lineTo(x, y);
    else context.moveTo(x, y);
  }
  context.lineWidth = 2;
  context.strokeStyle = "#d1eac2";
  context.lineCap = "round";
  context.setLineDash([4, 6]);
  context.stroke();
}

function renderDiscovery() {
  const discovery = $("#mission-discovery");
  const note = mission?.trail.at(-1);
  const passage = mission?.stage?.leg && mission.passage;
  discovery.hidden = mission?.phase !== "finished" && !newMarker;
  discovery.toggleAttribute("data-chest", mission?.phase === "finished");
  if (!note && !passage) return;
  discovery.querySelector("strong").textContent = mission.phase === "finished" ? "Coffre ouvert"
    : passage ? `Passage confirmé · ${passage}` : `${note.name} · balise ${mission.found.length}`;
  discovery.querySelector("span").textContent = mission.phase === "finished" ? "L’île est entièrement explorée."
    : passage ? "La radio peut transmettre le cap suivant." : `Scellé ${note.seal.word} ajouté au carnet.`;
}

function renderTrail() {
  const records = mission?.trail ?? [];
  $("#mission-notebook-link").hidden = !records.length;
  if (!records.length && notebook.open) notebook.close();
  $("#mission-trail").replaceChildren(...records.map(({ coordinate, name, call, seal }) => {
    const row = document.createElement("li");
    const location = document.createElement("strong");
    location.textContent = `${coordinate} · ${name} (${call})`;
    row.append(location);
    if (seal) {
      const code = document.createElement("span");
      code.textContent = `${seal.word} · ${seal.axis.toLowerCase()} ${seal.value}`;
      row.append(code);
    }
    return row;
  }));
}

function renderSendProgress(decoded) {
  if (!mission?.message || !decoded) return;
  const expected = mission.message.replaceAll(" ", "");
  const sent = decoded.replaceAll(" ", "");
  $("#mission-send-progress").textContent = expected.startsWith(sent)
    ? `${sent.length} / ${expected.length} caractères confirmés`
    : "Le texte décodé diverge du message. Effacez l’envoi puis recommencez.";
}

function formatTime(ms) {
  const seconds = Math.floor(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function render() {
  const active = mission?.phase === "active";
  const radio = mission?.role === "radio";
  const sending = Boolean(active && radio && !mission.radioReady);
  const navigator = Boolean(active && !radio);
  if (!sending) key.cancel();
  keyButton.disabled = !sending;
  $("#mission-key-panel").hidden = !sending;
  dock.hidden = !active;
  if (!active && guide.open) guide.close();
  document.body.toggleAttribute("data-mission-active", active);
  renderMap();
  renderTrail();
  renderDiscovery();
  clearInterval(clockTimer);
  const at = performance.now();
  const tick = () => {
    $("#mission-clock").value = formatTime((mission?.elapsedMs ?? 0) + (mission?.penalty ?? 0) * 1000 + (active ? performance.now() - at : 0));
  };
  tick();
  if (active) clockTimer = setInterval(tick, 250);
  $("#mission-progress").textContent = `${mission?.found.length ?? 0} / ${mission?.total ?? 5} balises`;
  for (const [index, step] of stages.entries()) {
    const done = index < (mission?.found.length ?? 0);
    step.toggleAttribute("data-done", done);
    if (mission?.phase === "active" && index === mission.found.length) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  }
  const penalty = $("#mission-penalty");
  penalty.textContent = mission?.penalty ? `+${mission.penalty} s` : "";
  penalty.setAttribute("aria-label", mission?.penalty ? `${mission.penalty} secondes de pénalité` : "");
  if (!mission) return;
  $("#mission-role").textContent = mission.phase === "finished" ? "Piste terminée" : radio ? "Radio" : "Navigation";
  $("#mission-team").textContent = mission.players.map(({ name, online }) => `${name}${online ? "" : " (déconnecté)"}`).join(" · ");
  $("#mission-status").textContent = {
    waiting: "Partagez le lien pour attendre votre partenaire.",
    paused: "Mission en pause. Le chrono reprend au retour de votre partenaire.",
    active: radio ? (mission.radioReady ? "Message validé. Votre partenaire peut choisir un repère." : `Transmettez le message à ${mission.wpm} WPM.`)
      : (mission.radioReady ? "Interprétez le message, puis validez un repère sur la carte." : "Écoutez votre partenaire. Les repères s’activent à la fin du message."),
    finished: `Vous avez trouvé les cinq balises ensemble · ${mission.errors} ${mission.errors === 1 ? "erreur" : "erreurs"}.`
  }[mission.phase];
  $("#mission-share").hidden = mission.phase !== "waiting";
  $("#mission-instructions").hidden = !active;
  $("#mission-clue").hidden = !active || !radio;
  $("#mission-navigation").hidden = !navigator;
  $("#mission-trace").hidden = !active || (!radio && !mission.assisted);
  $("#mission-decoded").hidden = !navigator || !mission.assisted;
  $("#mission-send-progress").hidden = !active || !radio;
  $("#mission-reference-guide").hidden = !radio;
  $("#mission-dock-role").textContent = radio ? (sending ? "Radio · message à transmettre" : "Radio · message validé")
    : (mission.radioReady ? "Navigation · repère à valider" : "Navigation · en écoute");
  $("#mission-result").hidden = mission.phase !== "finished";
  $("#mission-restart").disabled = mission.players.some(({ online }) => !online);
  $("#mission-hint").disabled = Boolean(mission.hint);
  $("#mission-hint").textContent = mission.assisted ? "Indice gratuit" : "Indice (+15 s)";
  $("#mission-hint-text").textContent = mission.hint;
  if (active) {
    const { title, rule, leg, legs } = mission.stage;
    $("#mission-stage").textContent = legs > 1 ? `${title} · ${leg + 1}/${legs}` : title;
    $("#mission-rule").textContent = leg ? `Repartez du point de passage ${mission.passage} et interprétez le deuxième message.` : rule;
    $("#mission-guide-stage").textContent = $("#mission-stage").textContent;
    $("#mission-guide-rule").textContent = $("#mission-rule").textContent;
  }
  if (active && radio && mission.message) {
    $("#mission-message").value = mission.message;
    $("#mission-reference").textContent = [...new Set(mission.message.replaceAll(" ", ""))]
      .map((character) => `${character} ${MORSE[character].replaceAll("-", "━")}`).join("   ·   ");
    const unit = Math.round(1200 / mission.wpm);
    $("#mission-pace").textContent = `Point ${unit} ms · trait ${3 * unit} ms · pause entre caractères ${3 * unit} ms`;
  }
}

entry.addEventListener("submit", (event) => {
  event.preventDefault();
  const callsign = name.value.trim().toUpperCase();
  if (missionId) socket.emit("mission:join", { id: missionId, name: callsign, seat: seat() });
  else socket.emit("mission:create", { name: callsign, assisted: $("#mission-assisted").checked });
});
$("#mission-new").addEventListener("click", () => { setRoom(null); renderEntry(); showError(""); });
$("#mission-leave").addEventListener("click", () => { socket.emit("mission:leave"); showEntry(""); });
$("#mission-clear").addEventListener("click", () => { key.release(); socket.emit("mission:clear"); });
$("#mission-restart").addEventListener("click", () => socket.emit("mission:restart"));
$("#mission-hint").addEventListener("click", () => socket.emit("mission:hint"));
$("#mission-notebook-link").addEventListener("click", () => notebook.showModal());
$("#mission-guide-open").addEventListener("click", () => guide.showModal());
coordinateToggle.addEventListener("click", () => {
  coordinatesVisible = coordinateToggle.getAttribute("aria-pressed") !== "true";
  renderMap();
});
$("#mission-confirm").addEventListener("click", () => {
  if (!selectedCoordinate || submitting) return;
  submitting = true;
  $("#mission-confirm").disabled = true;
  socket.emit("mission:guess", selectedCoordinate);
});
$("#mission-audio").addEventListener("click", async () => {
  try {
    await getAudio().resume();
    $("#mission-audio").textContent = "Son activé";
  } catch {
    showError("Le navigateur n’a pas activé l’audio.");
  }
});
$("#mission-replay").addEventListener("click", async () => {
  if (playing) return stopPlayback();
  const id = {};
  playback = id;
  const started = await player.play(pulsePlan(pulses), 1, stopPlayback);
  if (playback !== id) return;
  playing = started;
  if (!started) showError("Activez le son pour réécouter la transmission.");
  updateReplay();
});
$("#mission-invite").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $("#mission-share-status").textContent = "Lien copié.";
  } catch {
    $("#mission-link").hidden = false;
    $("#mission-link").select();
    $("#mission-share-status").textContent = "Copiez le lien sélectionné.";
  }
});

socket.on("connect", () => {
  renderEntry();
  if (seat()) socket.emit("mission:join", { id: missionId, seat: seat() });
});
socket.on("disconnect", () => {
  renderEntry();
  clearSignal();
  if (mission && mission.phase !== "finished") {
    selectedCoordinate = null;
    submitting = false;
    mission.phase = "paused";
    render();
  }
});
socket.on("mission:joined", ({ id, seat }) => showJoined(id, seat));
socket.on("mission:closed", showEntry);
socket.on("mission:state", (next) => {
  const changedStage = mission?.found.length !== next.found.length;
  const changedLeg = mission?.stage?.leg !== next.stage?.leg;
  if (changedStage || changedLeg || (mission?.radioReady && !next.radioReady)) {
    selectedCoordinate = null;
    submitting = false;
    clearSignal();
  } else if (next.wrong.includes(selectedCoordinate) || next.phase !== "active") {
    selectedCoordinate = null;
    submitting = false;
  }
  if ((changedStage && next.found.length) || (changedLeg && next.stage?.leg)) {
    newMarker = changedStage ? next.found.at(-1) : next.passage;
    clearTimeout(markerTimer);
    markerTimer = setTimeout(() => { newMarker = null; renderMap(); renderDiscovery(); }, 3500);
  }
  mission = next;
  render();
});
socket.on("mission:clear", clearSignal);
socket.on("mission:recording", (saved) => {
  pulses = saved;
  trace.reset();
  for (const pulse of saved) trace.appendPulse(pulse);
  updateReplay();
});
socket.on("mission:pulse", (pulse) => {
  pulses.push(pulse);
  trace.appendPulse(pulse);
  updateReplay();
});
socket.on("mission:decoded", (decoded) => {
  $("#mission-decoded").value = decoded;
  renderSendProgress(decoded);
});
socket.on("mission:signal:state", (event) => {
  if (audio?.state !== "running") return;
  remoteOrigin ??= { timestamp: event.timestamp, time: audio.currentTime + .095 };
  const at = event.forced ? audio.currentTime : Math.max(audio.currentTime, remoteOrigin.time + (event.timestamp - remoteOrigin.timestamp) / 1000);
  if (event.state === 1) {
    stopPlayback();
    stopKeyTone(remoteVoice);
    remoteVoice = startKeyTone(audio, audioSettings, at);
  } else {
    stopKeyTone(remoteVoice, at);
    remoteVoice = null;
  }
});
socket.on("protocol:error", ({ message }) => {
  if (mission && mission.phase === "paused" && !entry.hidden) renderEntry();
  showError(message);
});
window.addEventListener("pagehide", stopTones);
renderEntry();
render();
