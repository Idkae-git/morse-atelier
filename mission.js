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
const trace = createMorseTimeline($("#mission-timeline"), "Le signal arrive ici.");
const name = $("#mission-name");
name.value = localStorage.getItem("morse-live-callsign") || "";
const audioSettings = {
  tone: Number(localStorage.getItem("morse-live-tone")) || 600,
  volume: Number(localStorage.getItem("morse-live-volume") ?? 35)
};
const terrain = ["whwwhw", "hlhlww", "wlllhw", "hllhlw", "wlhllw", "wwhlhw"];
const land = { w: ["water", "≈", "mer"], l: ["land", "♧", "bois"], h: ["hill", "▲", "relief"] };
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

const player = createSignalPlayer(getAudio, () => audioSettings);

function getAudio() {
  audio ??= new AudioContext();
  return audio;
}

for (const [row, line] of terrain.entries()) {
  for (const [column, surface] of [...line].entries()) {
    const coordinate = `${"ABCDEF"[row]}${column + 1}`;
    const cell = document.createElement("button");
    const icon = document.createElement("span");
    icon.className = "terrain-icon";
    icon.setAttribute("aria-hidden", "true");
    cell.className = "mission-cell";
    cell.type = "button";
    cell.dataset.coordinate = coordinate;
    cell.append(coordinate, icon);
    cell.addEventListener("click", () => {
      if (cell.getAttribute("aria-disabled") !== "true") socket.emit("mission:guess", coordinate);
    });
    cells.set(coordinate, { cell, icon, row, column, surface });
    board.append(cell);
  }
}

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
  for (const [coordinate, { cell, icon, row, column, surface }] of cells) {
    const marker = found.indexOf(coordinate);
    const passage = mission?.passage === coordinate;
    const visible = mission?.phase === "finished" || found.some((beacon) => {
      const vertical = Math.abs("ABCDEF".indexOf(beacon[0]) - row);
      const horizontal = Math.abs(Number(beacon[1]) - 1 - column);
      return vertical + horizontal <= 1;
    });
    const [type, symbol, label] = land[surface];
    cell.dataset.terrain = visible ? type : "";
    cell.toggleAttribute("data-passage", passage);
    cell.toggleAttribute("data-found", marker !== -1);
    cell.toggleAttribute("data-wrong", mission?.wrong.includes(coordinate) ?? false);
    cell.setAttribute("aria-disabled", String(!canGuess || marker !== -1 || passage || cell.hasAttribute("data-wrong")));
    cell.setAttribute("aria-label", marker !== -1 ? `${coordinate}, balise ${marker + 1} · ${mission.trail[marker].name}`
      : `${coordinate}${passage ? ", point de passage" : visible ? `, ${label}` : ""}`);
    icon.textContent = marker !== -1 ? String(marker + 1) : passage ? "◆" : visible ? symbol : "";
  }
}

function renderTrail() {
  const notebook = $("#mission-notebook");
  const records = mission?.trail ?? [];
  notebook.hidden = !records.length;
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
  document.body.toggleAttribute("data-sending", sending);
  document.body.toggleAttribute("data-mission-active", active);
  renderMap();
  renderTrail();
  clearInterval(clockTimer);
  const at = performance.now();
  const tick = () => {
    $("#mission-clock").value = formatTime((mission?.elapsedMs ?? 0) + (mission?.penalty ?? 0) * 1000 + (active ? performance.now() - at : 0));
  };
  tick();
  if (active) clockTimer = setInterval(tick, 250);
  $("#mission-progress").textContent = `${mission?.found.length ?? 0} / ${mission?.total ?? 5} balises`;
  $("#mission-penalty").textContent = mission?.penalty ? `+${mission.penalty} s de pénalité` : "";
  $("#mission-compass").hidden = !active;
  if (!mission) return;
  $("#mission-role").textContent = mission.phase === "finished" ? "Piste terminée" : radio ? "Radio" : "Navigation";
  $("#mission-team").textContent = mission.players.map(({ name, online }) => `${name}${online ? "" : " (déconnecté)"}`).join(" · ");
  $("#mission-status").textContent = {
    waiting: "Partagez le lien pour attendre votre partenaire.",
    paused: "Mission en pause. Le chrono reprend au retour de votre partenaire.",
    active: radio ? (mission.radioReady ? "Message validé. Votre partenaire peut choisir une case." : "Transmettez le message à 12 WPM.")
      : (mission.radioReady ? "Interprétez le message, puis choisissez la case sur la carte." : "Écoutez votre partenaire. La carte s’active quand son message est complet."),
    finished: `Vous avez trouvé les cinq balises ensemble · ${mission.errors} ${mission.errors === 1 ? "erreur" : "erreurs"}.`
  }[mission.phase];
  $("#mission-share").hidden = mission.phase !== "waiting";
  $("#mission-instructions").hidden = !active;
  $("#mission-clue").hidden = !active || !radio;
  $("#mission-navigation").hidden = !navigator;
  $("#mission-trace").hidden = !active || (!radio && !mission.assisted);
  $("#mission-result").hidden = mission.phase !== "finished";
  $("#mission-restart").disabled = mission.players.some(({ online }) => !online);
  $("#mission-hint").disabled = Boolean(mission.hint);
  $("#mission-hint-text").textContent = mission.hint;
  if (active) {
    const { title, rule, leg, legs } = mission.stage;
    $("#mission-stage").textContent = legs > 1 ? `${title} · ${leg + 1}/${legs}` : title;
    $("#mission-rule").textContent = leg ? `Repartez du point de passage ${mission.passage} et interprétez le deuxième message.` : rule;
  }
  if (active && radio && mission.message) {
    $("#mission-message").value = mission.message;
    $("#mission-reference").textContent = [...new Set(mission.message.replaceAll(" ", ""))]
      .map((character) => `${character} ${MORSE[character].replaceAll("-", "━")}`).join("   ·   ");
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
    mission.phase = "paused";
    render();
  }
});
socket.on("mission:joined", ({ id, seat }) => showJoined(id, seat));
socket.on("mission:closed", showEntry);
socket.on("mission:state", (next) => {
  const changedStage = mission?.found.length !== next.found.length;
  if (changedStage || mission?.stage?.leg !== next.stage?.leg || mission?.radioReady && !next.radioReady) clearSignal();
  if (changedStage) {
    $("#mission-notebook").open = next.found.length >= 2;
    $("#mission-reference-guide").open = next.found.length === 0;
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
