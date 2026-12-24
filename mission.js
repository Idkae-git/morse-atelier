import { bindMorseKey, createKeySender, startKeyTone, stopKeyTone } from "./live-key.js";
import { createMorseTimeline } from "./live-timeline.js";
import { createSignalPlayer, pulsePlan } from "./live-signal-audio.js";
import { MORSE } from "./morse-alphabet.js";

const $ = (selector) => document.querySelector(selector);
const socket = window.io();
const sendKey = createKeySender(socket, "mission:key");
const keyButton = $("#key");
const entry = $("#mission-entry");
const name = $("#mission-name");
const codeInput = $("#mission-code");
const dock = $("#mission-dock");
const journal = $("#mission-journal");
const stageImage = $("#mission-scene");
const stageArt = $(".mission-art");
const motion = matchMedia("(prefers-reduced-motion: no-preference)");
const actionPanel = $("#mission-actions");
const chart = $(".mission-chart");
const pathCanvas = $("#mission-path");
const chapters = [...$("#mission-chapters").children];
const trace = createMorseTimeline($("#mission-timeline"), "Le signal arrive ici.");
const routes = $("#mission-markers");
const audioSettings = window.morseAudio;
const settings = audioSettings.settings;

const places = {
  jetty: { label: "Jetée", x: 27, y: 25 },
  warehouse: { label: "Hangar", x: 63, y: 28 },
  watch: { label: "Maison de garde", x: 44, y: 41 },
  cove: { label: "Crique", x: 24, y: 59 },
  rail: { label: "Voie ferrée", x: 75, y: 49 },
  tunnel: { label: "Tunnel", x: 55, y: 65 },
  lighthouse: { label: "Phare", x: 64, y: 84 }
};
const pinButtons = new Map();
const scenes = {
  tune: ["watch", "Poste de veille", "Un appel dans le grésillement", "Une balise répète ses trois lettres quelque part sur l’île."],
  call: ["watch", "Fréquence de secours", "La balise se détache du bruit", "L’indicatif est aussi gravé sur l’une des portes de l’île."],
  route: ["coast", "Maison de garde", "Le pont a cédé", "Depuis la maison, deux chemins contournent l’éboulement."],
  tunnel: ["tunnel", "Sous la falaise", "Une grille bloque le passage", "Trois marques sont gravées autour du volant. Vous distinguez le relais de l’autre côté."],
  lantern: ["lantern", "Relais du phare", "À vous de changer de poste", "Près de la lentille, les trois leviers répondent encore. Au loin, le bateau attend."],
  ignite: ["lantern", "Salle des machines", "Le phare attend le top", "La lentille est prête. Une confirmation à chaque poste remettra la lumière en service."],
  rescued: ["rescue", "Au large · Liaison rétablie", "Le bateau a vu la lumière.", "Un faisceau balaie la baie. Le bateau répond et met le cap sur les eaux abritées."]
};

const invitedMission = () => new URLSearchParams(location.hash.slice(1)).get("mission");
let missionId = invitedMission();
let mission = null;
let joinByCode = false;
let view = "scene";
let selection = "";
let clockTimer;
let pulses = [];
let decoded = "";
let audio;
let atmosphere;
let playback = null;
let remoteOrigin;
let remoteVoice;
let sidetone;

const player = createSignalPlayer(getAudio, () => settings);
name.value = localStorage.getItem("morse-live-callsign") || "";

const readable = (pattern) => pattern.replaceAll(".", "·").replaceAll("-", "━");
function morseMarks(text) {
  return [...text].map((letter) => readable(MORSE[letter])).join(" / ");
}

for (const [letter, pattern] of Object.entries(MORSE)) {
  const title = document.createElement("dt");
  const description = document.createElement("dd");
  title.textContent = letter;
  description.textContent = readable(pattern);
  $("#mission-alphabet").append(title, description);
}
for (const [id, place] of Object.entries(places)) {
  const pin = document.createElement("button");
  pin.className = "mission-pin";
  pin.type = "button";
  pin.textContent = place.label;
  pin.style.setProperty("--pin-x", `${place.x}%`);
  pin.style.setProperty("--pin-y", `${place.y}%`);
  pin.addEventListener("click", () => selectOption(id));
  pinButtons.set(id, pin);
  routes.append(pin);
}

function getAudio() {
  if (!audio) {
    audio = new AudioContext();
    audio.addEventListener("statechange", renderSound);
  }
  return audio;
}

function atmosphereFor(context) {
  const buffer = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
  const samples = buffer.getChannelData(0);
  let sample = 0;
  for (let i = 0; i < samples.length; i++) {
    sample = (sample + (Math.random() * 2 - 1) * .19) / 1.15;
    samples[i] = sample * Math.min(1, i / 220, (samples.length - i - 1) / 220);
  }
  const sea = context.createBufferSource();
  const filter = context.createBiquadFilter();
  const swell = context.createGain();
  const lfo = context.createOscillator();
  const depth = context.createGain();
  const volume = context.createGain();
  sea.buffer = buffer;
  sea.loop = true;
  filter.type = "lowpass";
  swell.gain.value = .62;
  lfo.frequency.value = .17;
  depth.gain.value = .34;
  volume.gain.value = 0;
  lfo.connect(depth).connect(swell.gain);
  sea.connect(filter).connect(swell).connect(volume).connect(audioSettings.output(context));
  sea.start();
  lfo.start();
  return { filter, volume };
}

function updateAtmosphere() {
  if (!atmosphere || !audio) return;
  const step = mission?.adventure.step;
  const outside = !step || ["route", "rescued"].includes(step);
  const tuning = step === "tune" && mission?.adventure.meter;
  const volume = tuning ? .055 + .09 * (1 - tuning.strength / 100) : outside ? .22 : .12;
  atmosphere.filter.frequency.setTargetAtTime(tuning ? 1500 : outside ? 900 : 450, audio.currentTime, .14);
  atmosphere.volume.gain.setTargetAtTime(settings.sound && !playback && !document.hidden ? volume : 0, audio.currentTime, .16);
}

function renderSound() {
  $("#mission-sound").hidden = !settings.sound || audio?.state === "running";
}

async function unlockSound() {
  try {
    const context = getAudio();
    if (context.state !== "running") await context.resume();
    if (!settings.sound) return false;
    atmosphere ??= atmosphereFor(context);
    renderSound();
    updateAtmosphere();
    return true;
  } catch {
    showError("Le navigateur n’a pas activé l’audio.");
    return false;
  }
}

function stopPlayback() {
  player.stop();
  playback = null;
  renderPlayback();
  updateAtmosphere();
}

function clearSignal({ keepSidetone = false } = {}) {
  stopPlayback();
  if (!keepSidetone && sidetone) {
    stopKeyTone(sidetone);
    sidetone = null;
  }
  if (remoteVoice) stopKeyTone(remoteVoice);
  remoteVoice = remoteOrigin = null;
  pulses = [];
  decoded = "";
  trace.reset();
  renderSignal();
}

function renderPlayback() {
  $("#mission-beacon-play").textContent = playback === "beacon" ? "Arrêter la balise" : "Écouter la balise";
  $("#mission-replay").textContent = playback === "radio" ? "Arrêter l’écoute" : "Réécouter";
  $("#mission-replay").disabled = !pulses.length;
}

async function playSignal(source, plan) {
  if (playback === source) { stopPlayback(); return; }
  if (!settings.sound) {
    $(".mission-audio-settings").open = true;
    showError("Réactivez le son pour écouter le signal.");
    return;
  }
  const current = mission;
  if (!await unlockSound()) return;
  if (mission !== current && (mission?.adventure.step !== current?.adventure.step || mission?.adventure.run !== current?.adventure.run)) return;
  playback = source;
  renderPlayback();
  updateAtmosphere();
  if (!await player.play(plan, 1, stopPlayback) && playback === source) stopPlayback();
}

function beaconPlan(text, wpm) {
  const unit = 1200 / wpm;
  const marks = [...text].flatMap((character, index) => [...MORSE[character]].map((mark, markIndex) => ({
    duration: unit * (mark === "-" ? 3 : 1),
    gapBefore: { duration: unit * (markIndex ? 1 : index ? 3 : 0) }
  })));
  return pulsePlan(marks);
}

const key = bindMorseKey(keyButton, {
  onPress() {
    stopPlayback();
    sendKey(1);
    if (settings.sound) {
      unlockSound();
      if (audio) sidetone = startKeyTone(audio, settings);
    }
  },
  onRelease(send) {
    if (send) sendKey(0);
    if (sidetone) stopKeyTone(sidetone);
    sidetone = null;
  }
});

function showError(message) {
  const insideEntry = joinByCode && !mission;
  for (const [selector, visible] of [["#mission-error", !insideEntry], ["#mission-code-error", insideEntry]]) {
    const alert = $(selector);
    alert.textContent = visible ? message : "";
    alert.hidden = !(visible && message);
  }
}
function setRoom(id) {
  missionId = id;
  const url = new URL(location.href);
  url.hash = id ? new URLSearchParams({ mission: id }).toString() : "";
  history.replaceState(null, "", url);
}
function getSeat() { return missionId && sessionStorage.getItem(`morse-seat-${missionId}`); }
function resumeMission() {
  const seat = getSeat();
  if (socket.connected && seat) socket.emit("mission:join", { id: missionId, seat, reconnect: true });
}

function renderEntry() {
  const joining = missionId || joinByCode;
  $("#mission-enter").textContent = joining ? "Rejoindre l’expédition" : "Ouvrir une expédition";
  $("#mission-enter").disabled = !socket.connected;
  $("#mission-assist-choice").hidden = Boolean(joining);
  $("#mission-join-code").hidden = joinByCode;
  $("#mission-new").hidden = !joining;
  $("#mission-code-field").hidden = !joinByCode;
  codeInput.required = joinByCode;
  codeInput.disabled = !joinByCode;
}
function resetEntry(message) {
  if (missionId) sessionStorage.removeItem(`morse-seat-${missionId}`);
  setRoom(null);
  mission = null;
  joinByCode = false;
  codeInput.value = "";
  selection = "";
  view = "scene";
  journal.close();
  clearSignal();
  renderEntry();
  render();
  showError(message);
}
function setView(next) {
  view = next;
  renderStage();
}
function renderStage() {
  const adventure = mission?.adventure;
  const option = adventure?.step === "call" && adventure.options.find(({ id }) => id === selection);
  let scene = ["coast", "23 h 47 · Au large", "Le phare vient de s’éteindre.", "Dans le brouillard, un bateau attend. Sur la fréquence de secours, trois lettres se répètent."];
  if (mission?.phase !== "waiting" && adventure) {
    scene = scenes[adventure.step];
    if (adventure.step === "branch") scene = [adventure.route, adventure.routeTitle, adventure.route === "cove" ? "Une batterie sous le plancher" : "Une ligne dans la nuit", adventure.scene];
    if (option) scene = ["plaque", "Plaque d’identification", option.label, `Indicatif gravé dans le métal · ${option.plaque}`];
  }
  if (stageImage.dataset.art !== scene[0]) {
    stageImage.dataset.art = scene[0];
    if (motion.matches) {
      stageArt.getAnimations().forEach((animation) => animation.cancel());
      stageArt.animate([{ opacity: .35, transform: "scale(1.02)" }, { opacity: 1, transform: "none" }], { duration: 540, easing: "ease-out" });
    }
  }
  stageImage.toggleAttribute("data-rescued", adventure?.step === "rescued");
  for (const [index, selector] of ["#mission-scene-location", "#mission-scene-title", "#mission-scene-text"].entries()) {
    const element = $(selector);
    if (element.textContent !== scene[index + 1]) element.textContent = scene[index + 1];
  }
  stageImage.hidden = view !== "scene";
  $("#mission-map").hidden = view !== "map";
  $("#mission-view-scene").setAttribute("aria-pressed", String(view === "scene"));
  $("#mission-view-map").setAttribute("aria-pressed", String(view === "map"));
  drawPath();
}

function drawPath() {
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  const context = pathCanvas.getContext("2d");
  if (!context || !width || !height) return;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  pathCanvas.width = width * density;
  pathCanvas.height = height * density;
  context.scale(density, density);
  const visited = mission?.adventure.visited ?? [];
  context.beginPath();
  visited.forEach((place, index) => {
    const { x, y } = places[place];
    if (index) context.lineTo(x * width / 100, y * height / 100);
    else context.moveTo(x * width / 100, y * height / 100);
  });
  context.strokeStyle = "#ffda99";
  context.lineWidth = 2;
  context.setLineDash([4, 4]);
  context.stroke();
}
new ResizeObserver(drawPath).observe(chart);
new ResizeObserver(() => document.body.style.setProperty("--mission-key-height", `${dock.offsetHeight}px`)).observe(dock);

function renderMap() {
  const adventure = mission?.adventure;
  const routeChoice = adventure?.step === "route";
  for (const [id, pin] of pinButtons) {
    pin.disabled = mission?.phase !== "active" || !(routeChoice || mission.radioReady) || !adventure.markers.includes(id);
    pin.toggleAttribute("data-visited", Boolean(adventure?.visited.includes(id)));
    pin.toggleAttribute("data-current", Boolean(adventure?.focus === id && mission.phase !== "waiting"));
  }
  $("#mission-map-note").textContent = routeChoice ? "Le pont est coupé. La crique et la voie ferrée restent accessibles."
    : adventure?.visited.length ? adventure.visited.map((id) => places[id].label).join(" → ")
    : "La côte de l’île, de la jetée jusqu’au phare.";
}

function renderJournal() {
  const records = mission?.adventure.records ?? [];
  $("#mission-journal-empty").hidden = Boolean(records.length);
  $("#mission-records").replaceChildren(...records.map(({ title, detail }) => {
    const item = document.createElement("li");
    const label = document.createElement("strong");
    const text = document.createElement("p");
    label.textContent = title;
    text.textContent = detail;
    item.append(label, text);
    return item;
  }));
}

function act(action, value) {
  if (mission?.phase !== "active") return;
  const { run, step } = mission.adventure;
  socket.emit("mission:act", { run, step, action, value });
}

function selectOption(id) {
  const state = mission?.adventure;
  if (!state?.options.some((option) => option.id === id)) return;
  if (state.count > 1) {
    if (selection.length >= state.count) return;
    selection += id;
  } else selection = id;
  if (state.step === "call") setView("scene");
  renderActions();
}

function actionButton(label, type, callback) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = type;
  button.textContent = label;
  button.addEventListener("click", callback);
  return button;
}

function renderActions() {
  const state = mission?.adventure;
  const ignition = state?.step === "ignite";
  const choosing = state?.options.length && (state.step === "route" || mission.radioReady);
  actionPanel.hidden = mission?.phase !== "active" || !(ignition || choosing);
  if (actionPanel.hidden) return;
  const focus = actionPanel.contains(document.activeElement) ? document.activeElement.dataset.control : null;
  if (ignition) {
    const button = actionButton(state.armed.you ? "Votre poste est prêt" : mission.role === "radio" ? "Donner le top radio" : "Alimenter la lentille", "mission-action", () => act("arm"));
    button.disabled = state.armed.you;
    button.dataset.control = "arm";
    const readiness = document.createElement("p");
    readiness.setAttribute("role", "status");
    readiness.textContent = state.armed.partner ? "Votre partenaire est prêt." : "En attente de l’autre poste.";
    actionPanel.replaceChildren(button, readiness);
  } else {
    const list = document.createElement("div");
    list.className = "mission-choices";
    if (state.step === "call") list.classList.add("mission-plaques");
    if (state.step === "route") list.classList.add("mission-route-choices");
    if (state.step === "lantern") list.classList.add("mission-lamp-choices");
    const multiple = state.count > 1;
    for (const option of state.options) {
      const button = actionButton(option.label, "mission-option", () => selectOption(option.id));
      button.dataset.control = option.id;
      if (!multiple) button.setAttribute("aria-pressed", String(selection === option.id));
      if (option.mark) {
        const mark = document.createElement("span");
        mark.textContent = option.mark;
        button.prepend(mark);
      }
      if (option.detail || option.plaque) {
        const detail = document.createElement("small");
        detail.textContent = option.plaque || option.detail;
        button.append(detail);
      }
      list.append(button);
    }
    const confirmLabels = { call: "Ouvrir cette porte", route: "Emprunter ce chemin", tunnel: "Déverrouiller la grille", lantern: "Régler la lentille", branch: state.route === "cove" ? "Libérer la batterie" : "Rétablir la ligne" };
    const confirm = actionButton(confirmLabels[state.step], "mission-action", () => act(state.step === "route" ? "route" : "solve", selection));
    confirm.dataset.control = "confirm";
    confirm.disabled = multiple ? selection.length !== state.count : !selection;
    actionPanel.replaceChildren(list);
    if (multiple) {
      const display = document.createElement("output");
      display.className = "mission-sequence";
      display.setAttribute("aria-live", "polite");
      display.textContent = Array.from({ length: state.count }, (_, index) => state.options.find(({ id }) => id === selection[index])?.mark ?? "□").join("  ");
      const clear = actionButton("Reprendre l’ordre", "mission-pill", () => { selection = ""; renderActions(); });
      clear.dataset.control = "clear";
      actionPanel.append(display, clear);
    }
    actionPanel.append(confirm);
    if (state.feedback) {
      const feedback = document.createElement("p");
      feedback.className = "mission-feedback";
      feedback.setAttribute("role", "status");
      feedback.textContent = state.feedback;
      actionPanel.append(feedback);
    }
  }
  if (focus) [...actionPanel.querySelectorAll("button")].find((button) => button.dataset.control === focus && !button.disabled)?.focus({ preventScroll: true });
}

function renderSignal() {
  const state = mission?.adventure;
  const radio = mission?.role === "radio";
  $("#mission-decoded").value = decoded;
  const progress = $("#mission-send-progress");
  if (!decoded || !radio) progress.textContent = "";
  else if (mission.radioReady) progress.textContent = "Signal transmis";
  else if (state.message && !state.message.startsWith(decoded)) progress.textContent = "La lecture diverge. Vous pouvez effacer l’envoi.";
  else progress.textContent = decoded;
  renderPlayback();
}

function renderTuner() {
  const tuning = mission?.adventure.meter;
  const tuner = $("#mission-tuner");
  if (!tuning) { tuner.hidden = true; return; }
  const dial = $("#mission-frequency");
  if (tuner.hidden) dial.value = tuning.position;
  tuner.hidden = false;
  $(".mission-tuner-face").style.setProperty("--needle", `${(Number(dial.value) - 5) * 29}deg`);
  $("#mission-frequency-label").value = `Canal ${dial.value}`;
  $("#mission-strength").value = tuning.strength;
  $("#mission-strength-label").value = tuning.strength >= 75 ? "Signal proche" : tuning.strength >= 45 ? "Signal faible" : "Parasites";
}

function render() {
  const active = mission?.phase === "active";
  const radio = mission?.role === "radio";
  const state = mission?.adventure;
  const sending = Boolean(active && radio && (state.message || state.beacon) && !mission.radioReady);
  const receiving = Boolean(active && !radio && ["call", "branch", "tunnel", "lantern"].includes(state.step));
  if (!sending) key.cancel();
  keyButton.disabled = !sending;
  dock.hidden = !sending;
  document.body.toggleAttribute("data-key-dock", sending);
  entry.hidden = Boolean(mission);
  $("#mission-session").hidden = !mission;
  $("#mission-journal-open").hidden = !mission;
  $("#mission-lobby").hidden = mission?.phase !== "waiting";
  $("#mission-paused").hidden = mission?.phase !== "paused";
  $("#mission-game").hidden = !active;
  $("#mission-result").hidden = mission?.phase !== "finished";

  for (const [index, chapter] of chapters.entries()) {
    chapter.toggleAttribute("data-done", index < (state?.chapter ?? 0));
    if (index === (state?.chapter ?? 0)) chapter.setAttribute("aria-current", "step");
    else chapter.removeAttribute("aria-current");
  }
  clearInterval(clockTimer);
  const now = performance.now();
  function tick() {
    const seconds = Math.floor(((mission?.elapsedMs ?? 0) + (active ? performance.now() - now : 0)) / 1000);
    $("#mission-clock").value = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  }
  tick();
  if (active) clockTimer = setInterval(tick, 500);

  renderStage();
  renderMap();
  renderJournal();
  updateAtmosphere();
  if (!mission) return;
  $("#mission-role").textContent = mission.phase === "finished" ? "Liaison rétablie" : radio ? "Radio" : "Navigation";
  $("#mission-team").textContent = mission.players.map(({ name, online }) => name + (online ? "" : " (hors ligne)")).join(" · ");
  $("#mission-restart").disabled = mission.players.some(({ online }) => !online);
  $("#mission-summary").textContent = state.routeTitle ? `${state.routeTitle} vous a menés au phare. L’équipage est en sécurité.` : "";
  if (!active) return;

  $("#mission-objective-title").textContent = state.title;
  $("#mission-objective").textContent = state.instructions;
  $("#mission-hint").disabled = Boolean(mission.hint);
  $("#mission-hint-text").textContent = mission.hint;
  $("#mission-beacon").hidden = !state.beacon;
  $("#mission-beacon-marks").value = state.beacon ? morseMarks(state.beacon) : "";
  $("#mission-reception").hidden = !receiving;
  $("#mission-listening").textContent = mission.radioReady ? "Message reçu" : "Écoute de la fréquence…";
  $("#mission-decoded").hidden = !receiving || !mission.assisted;
  $("#mission-trace").hidden = !(sending || receiving);
  $("#mission-message").value = state.message || "Relayer la balise";
  renderTuner();
  renderActions();
  renderSignal();
}

entry.addEventListener("submit", (event) => {
  event.preventDefault();
  if (settings.sound) unlockSound();
  const callsign = name.value.trim().toUpperCase();
  if (missionId) socket.emit("mission:join", { id: missionId, name: callsign, seat: getSeat() });
  else if (joinByCode) socket.emit("mission:join", { code: codeInput.value, name: callsign });
  else socket.emit("mission:create", { name: callsign, assisted: $("#mission-assisted").checked, scenario: "last-signal" });
  showError("");
});
$("#mission-join-code").addEventListener("click", () => {
  resetEntry("");
  joinByCode = true;
  renderEntry();
  codeInput.focus();
});
$("#mission-new").addEventListener("click", () => resetEntry(""));
$("#mission-leave").addEventListener("click", () => { socket.emit("mission:leave"); resetEntry(""); });
$("#mission-restart").addEventListener("click", () => socket.emit("mission:restart"));
$("#mission-view-scene").addEventListener("click", () => setView("scene"));
$("#mission-view-map").addEventListener("click", () => setView("map"));
$("#mission-journal-open").addEventListener("click", () => journal.showModal());
$("#mission-hint").addEventListener("click", () => socket.emit("mission:hint"));
$("#mission-clear").addEventListener("click", () => { key.release(); socket.emit("mission:clear"); });
$("#mission-frequency").addEventListener("input", (event) => { act("tune", Number(event.target.value)); renderTuner(); });
$("#mission-sound").addEventListener("click", unlockSound);
$("#mission-sound-enabled").addEventListener("change", () => { if (settings.sound) unlockSound(); });
audioSettings.subscribe(() => {
  renderSound();
  if (settings.sound) return;
  if (sidetone) stopKeyTone(sidetone);
  if (remoteVoice) stopKeyTone(remoteVoice);
  sidetone = remoteVoice = remoteOrigin = null;
  stopPlayback();
});
$("#mission-beacon-play").addEventListener("click", () => playSignal("beacon", beaconPlan(mission.adventure.beacon, mission.wpm)));
$("#mission-replay").addEventListener("click", () => playSignal("radio", pulsePlan(pulses)));
async function copyInvitation(input, success, fallback) {
  try {
    await navigator.clipboard.writeText(input.value);
    $("#mission-share-status").textContent = success;
  } catch {
    input.hidden = false;
    input.focus();
    input.select();
    $("#mission-share-status").textContent = fallback;
  }
}
$("#mission-invite").addEventListener("click", () => copyInvitation($("#mission-link"), "Lien copié.", "Copiez le lien sélectionné."));
$("#mission-copy-code").addEventListener("click", () => copyInvitation($("#mission-invite-code"), "Code copié.", "Copiez le code sélectionné."));

socket.on("connect", () => {
  renderEntry();
  resumeMission();
});
window.addEventListener("hashchange", () => {
  const id = invitedMission();
  if (mission || id === missionId) return;
  missionId = id;
  joinByCode = false;
  showError("");
  renderEntry();
  resumeMission();
});
socket.on("disconnect", () => {
  renderEntry();
  clearSignal();
  if (mission && mission.phase !== "finished") {
    mission.phase = "paused";
    render();
  }
});
socket.on("mission:joined", ({ id, seat, code }) => {
  setRoom(id);
  joinByCode = false;
  localStorage.setItem("morse-live-callsign", name.value.trim().toUpperCase());
  sessionStorage.setItem(`morse-seat-${id}`, seat);
  $("#mission-invite-code").value = `${code.slice(0, 3)}-${code.slice(3)}`;
  $("#mission-link").value = location.href;
  $("#mission-share-status").textContent = "";
  $("#mission-link").hidden = true;
  showError("");
});
socket.on("mission:closed", resetEntry);
socket.on("mission:state", (next) => {
  if (!next.adventure) {
    resetEntry("Cette invitation correspond à l’ancien parcours. Ouvrez une nouvelle expédition.");
    socket.disconnect().connect();
    return;
  }
  const changed = mission?.adventure.step !== next.adventure.step || mission?.adventure.run !== next.adventure.run;
  const rescued = mission?.adventure.step === "ignite" && next.adventure.step === "rescued";
  const reenter = mission?.phase !== "active" && next.phase === "active";
  const wrong = mission?.errors !== next.errors;
  if (changed) clearSignal();
  if (changed || wrong) selection = "";
  if (changed || reenter) {
    $("#mission-tuner").hidden = true;
    view = next.role === "navigation" && ["tune", "call", "route"].includes(next.adventure.step) && next.phase === "active" ? "map" : "scene";
  }
  mission = next;
  render();
  if (rescued && settings.sound && audio?.state === "running") playSignal("reply", beaconPlan("K", next.wpm));
});
socket.on("mission:clear", () => clearSignal({ keepSidetone: true }));
socket.on("mission:recording", (saved) => {
  pulses = saved;
  trace.reset();
  for (const pulse of saved) trace.appendPulse(pulse);
  renderPlayback();
});
socket.on("mission:pulse", (pulse) => {
  pulses.push(pulse);
  trace.appendPulse(pulse);
  renderPlayback();
});
socket.on("mission:decoded", (message) => { decoded = message; renderSignal(); });
socket.on("mission:signal:state", (event) => {
  if (!settings.sound || audio?.state !== "running") return;
  remoteOrigin ??= { timestamp: event.timestamp, time: audio.currentTime + .095 };
  const at = event.forced ? audio.currentTime : Math.max(audio.currentTime, remoteOrigin.time + (event.timestamp - remoteOrigin.timestamp) / 1000);
  if (event.state === 1) {
    stopPlayback();
    stopKeyTone(remoteVoice);
    remoteVoice = startKeyTone(audio, settings, at);
  } else {
    stopKeyTone(remoteVoice, at);
    remoteVoice = null;
  }
});
socket.on("protocol:error", ({ message }) => { showError(message); });
document.addEventListener("visibilitychange", updateAtmosphere);
window.addEventListener("pagehide", () => clearSignal());
renderEntry();
render();
