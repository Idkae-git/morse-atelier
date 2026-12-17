const socket = window.io({ reconnection: true, reconnectionDelay: 500, timeout: 5000 });
const $ = (selector) => document.querySelector(selector);
const state = {
  stationId: null, sessionId: null, sequence: 0, callsign: "", joined: false,
  channelId: null, channels: [], stations: [], busy: true, transmitter: null,
  activeInput: null, keyEvent: null, currentTransmission: null, audioContext: null,
  localVoice: null, remoteVoices: new Map(), audioTimelines: new Map(), pingTimer: null,
  race: null, raceTimer: null
};
const settings = {
  wpm: Number(localStorage.getItem("morse-live-wpm")) || 12,
  tone: Number(localStorage.getItem("morse-live-tone")) || 600,
  volume: Number(localStorage.getItem("morse-live-volume") ?? 35),
  jitter: Number(localStorage.getItem("morse-live-jitter")) || 90,
  sound: localStorage.getItem("morse-live-sound") !== "false"
};
const stationThemes = {
  atelier: "#c7f36b", amber: "#ffc166", blue: "#7dd3fc", violet: "#c4b5fd", mono: "#e5e7eb"
};
const silenceLabels = {
  signal: "Silence dans la lettre",
  letter: "Espace entre lettres",
  word: "Espace entre mots"
};
const themeSelect = $("#station-theme");
const appearancePanel = $("#station-appearance");
const accentInput = $("#station-accent");
const timeline = $("#timeline");
const displayControls = document.querySelectorAll("[data-display]");
const savedAccent = localStorage.getItem("morse-live-custom-accent") || "";
let customAccent = /^#[0-9a-f]{6}$/i.test(savedAccent) ? savedAccent : stationThemes.atelier;

function readableAccent(hex) {
  const [red, green, blue] = hex.slice(1).match(/../g).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  return luminance >= 0.25 ? hex : `color-mix(in srgb-linear, ${hex}, white 26%)`;
}

function applyStationTheme() {
  const root = document.documentElement;
  const theme = themeSelect.value;
  const accent = theme === "custom" ? customAccent : stationThemes[theme];
  accentInput.value = accent;
  if (theme === "atelier") {
    delete root.dataset.stationTheme;
    root.style.removeProperty("--accent");
  } else {
    root.dataset.stationTheme = theme;
    root.style.setProperty("--accent", theme === "custom" ? readableAccent(accent) : accent);
  }
}

function showError(message) {
  $("#alert").textContent = message;
  $("#alert").classList.remove("hidden");
  clearTimeout(showError.timer);
  showError.timer = setTimeout(() => $("#alert").classList.add("hidden"), 6000);
}
function setConnection(online, label) {
  $("#connection-light").classList.toggle("online", online);
  $("#connection-status").textContent = label;
  updateKeyAvailability();
}
function updateKeyAvailability() {
  const ownTransmission = state.transmitter?.id === state.stationId;
  const racing = racePlayer();
  const roundActive = state.race?.phase === "active";
  const canSend = racing ? roundActive : !state.busy || ownTransmission;
  const available = socket.connected && state.joined && state.channelId && canSend;
  $("#key").disabled = !available;
  $("#wpm").disabled = ownTransmission || playerInRound();
  $("#key-note").textContent = racing
    ? "Le KEY envoie votre essai dans la course. Quittez la course pour revenir à la radio."
    : "La vitesse d’émission est verrouillée jusqu’à la libération du canal.";
  const badge = $("#busy-label");
  if (!socket.connected) {
    badge.dataset.status = "offline";
    badge.textContent = "Hors ligne";
  } else if (!state.channelId) {
    badge.dataset.status = "offline";
    badge.textContent = "Rejoignez un canal";
  } else if (racing) {
    badge.dataset.status = roundActive ? "ready" : "offline";
    badge.textContent = roundActive ? "Course en cours" : "Course Morse · en attente";
  } else if (ownTransmission) {
    badge.dataset.status = "tx";
    badge.textContent = "En émission";
  } else if (state.busy) {
    badge.dataset.status = "busy";
    badge.textContent = `Occupé par ${state.transmitter?.callsign || "une station"}`;
  } else {
    badge.dataset.status = "ready";
    badge.textContent = "Canal libre";
  }
}
const racePlayer = () => state.race?.players.some((player) => player.id === state.stationId) ?? false;
const playerInRound = () => racePlayer() && ["countdown", "active"].includes(state.race.phase);

function renderRace() {
  const race = state.race;
  const players = race?.players ?? [];
  const phase = race?.phase ?? "waiting";
  const playing = racePlayer();
  const inRound = phase === "active" || phase === "countdown";
  const joined = socket.connected && state.joined && state.channelId;
  const canStart = joined && playing && !inRound && players.length >= 2;
  const join = $("#race-join");
  join.disabled = !joined || (inRound && !playing);
  join.textContent = playing ? "Quitter la course" : "Rejoindre la course";
  $("#race-level").disabled = !canStart;
  $("#race-start").disabled = !canStart;
  $("#race-badge").textContent = `${players.length} joueur${players.length > 1 ? "s" : ""}`;
  $("#race-board").classList.toggle("hidden", phase === "waiting");
  $("#race-attempt").classList.toggle("hidden", !playing || phase === "countdown");
  $("#race-reset").classList.toggle("hidden", !playing || phase !== "active");
  $("#race-target").textContent = race?.target ?? "—";

  const statuses = {
    waiting: players.length < 2 ? "En attente d’au moins deux joueurs." : "Choisissez un niveau pour lancer la manche.",
    countdown: "Préparez-vous. La cible sera révélée au départ.",
    active: playing ? "Partez ! Utilisez le KEY pour envoyer la cible." : "Manche en cours. Vous pourrez rejoindre la suivante."
  };
  let message = statuses[phase];
  if (!joined) message = "Rejoignez un canal pour jouer.";
  else if (phase === "finished") {
    const result = race.result;
    if (result.reason === "winner") {
      const time = (result.elapsedMs / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
      message = result.stationId === state.stationId
        ? `Vous gagnez en ${time} s !`
        : `${result.callsign} gagne en ${time} s.`;
    } else {
      message = result.reason === "players_left" ? "Manche arrêtée faute de joueurs." : "Temps écoulé. Aucun envoi correct.";
    }
  }
  $("#race-status").textContent = message;
  $("#race-players").replaceChildren(...players.map((player) => {
    const item = document.createElement("li");
    const you = player.id === state.stationId ? " · vous" : "";
    item.textContent = `${player.callsign}${you} · ${player.wins} victoire${player.wins > 1 ? "s" : ""}`;
    return item;
  }));
  updateKeyAvailability();
}

function updateRaceClock(remainingMs) {
  clearInterval(state.raceTimer);
  const clock = $("#race-clock");
  if (!Number.isFinite(remainingMs)) {
    clock.textContent = "";
    return;
  }
  const deadline = performance.now() + remainingMs;
  const prefix = state.race.phase === "countdown" ? "Départ dans" : "Temps restant";
  const tick = () => {
    const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    clock.textContent = `${prefix} ${seconds} s`;
    if (!seconds) clearInterval(state.raceTimer);
  };
  tick();
  if (remainingMs > 0) state.raceTimer = setInterval(tick, 150);
}
function text(element, value) { element.textContent = value; }

function ensureAudio() {
  if (!state.audioContext) state.audioContext = new AudioContext();
  if (state.audioContext.state === "suspended") {
    $("#audio-unlock").classList.remove("hidden");
    state.audioContext.resume()
      .then(() => $("#audio-unlock").classList.toggle("hidden", state.audioContext.state === "running"))
      .catch(() => $("#audio-unlock").classList.remove("hidden"));
  }
  if (state.audioContext.state === "running") $("#audio-unlock").classList.add("hidden");
  return state.audioContext;
}
function createVoice(startAt) {
  if (!settings.sound) return null;
  const context = ensureAudio();
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(settings.tone, startAt);
  gain.gain.setValueAtTime(0, startAt);
  gain.gain.linearRampToValueAtTime(settings.volume / 100 * 0.35, startAt + 0.008);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(startAt);
  return { oscillator, gain, startAt, stopped: false };
}
function stopVoice(voice, when) {
  if (!voice || voice.stopped || !state.audioContext) return;
  voice.stopped = true;
  const at = Math.max(when, state.audioContext.currentTime);
  voice.gain.gain.cancelScheduledValues(at);
  voice.gain.gain.setTargetAtTime(0, at, 0.006);
  try { voice.oscillator.stop(at + 0.035); } catch { /* already stopped */ }
}
function stopAllAudio() {
  stopVoice(state.localVoice, state.audioContext?.currentTime || 0);
  state.localVoice = null;
  for (const voice of state.remoteVoices.values()) stopVoice(voice, state.audioContext?.currentTime || 0);
  state.remoteVoices.clear();
  state.audioTimelines.clear();
}
function playRemoteSignal(event) {
  if (!settings.sound || event.stationId === state.stationId || playerInRound()) return;
  const context = ensureAudio();
  let timeline = state.audioTimelines.get(event.transmissionId);
  if (!timeline) {
    timeline = { senderOrigin: event.timestamp, audioOrigin: context.currentTime + settings.jitter / 1000 };
    state.audioTimelines.set(event.transmissionId, timeline);
  }
  const scheduled = event.forced ? context.currentTime : Math.max(context.currentTime + 0.004, timeline.audioOrigin + (event.timestamp - timeline.senderOrigin) / 1000);
  if (event.state === 1) {
    const old = state.remoteVoices.get(event.transmissionId);
    stopVoice(old, context.currentTime);
    state.remoteVoices.set(event.transmissionId, createVoice(scheduled));
  } else {
    stopVoice(state.remoteVoices.get(event.transmissionId), scheduled);
    state.remoteVoices.delete(event.transmissionId);
  }
}

function emitKey(keyState) {
  if (!socket.connected || !state.sessionId) return;
  socket.emit(state.keyEvent, { state: keyState, timestamp: performance.now(), sequence: ++state.sequence, sessionId: state.sessionId });
}
function typingTarget() {
  const active = document.activeElement;
  return active !== $("#key") && active?.matches("input, textarea, select, button, summary, a, #timeline");
}
function keyDown(source) {
  if (state.activeInput || $("#key").disabled) return;
  state.activeInput = source;
  state.keyEvent = racePlayer() ? "race:key" : "key:state";
  ensureAudio();
  state.localVoice = createVoice(state.audioContext.currentTime);
  $("#key").classList.add("pressed");
  $("#tx-light").classList.add("active");
  emitKey(1);
}
function keyUp(source, force = false) {
  if (!state.activeInput || (!force && state.activeInput !== source)) return;
  emitKey(0);
  stopLocalKey();
}
function stopLocalKey() {
  stopVoice(state.localVoice, state.audioContext?.currentTime || 0);
  state.localVoice = null;
  state.activeInput = null;
  state.keyEvent = null;
  $("#key").classList.remove("pressed");
  $("#tx-light").classList.remove("active");
}

function renderChannels() {
  const container = $("#channel-list");
  container.replaceChildren();
  for (const channel of state.channels) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `channel${channel.id === state.channelId ? " active" : ""}${channel.busy ? " busy" : ""}`;
    if (channel.id === state.channelId) button.setAttribute("aria-current", "true");
    const name = document.createElement("strong");
    name.textContent = `${channel.private ? "⌁ " : ""}${channel.name}`;
    const meta = document.createElement("span");
    meta.textContent = `${channel.stationCount} station${channel.stationCount > 1 ? "s" : ""} · ${channel.busy ? "occupé" : "libre"}`;
    button.append(name, meta);
    button.addEventListener("click", () => {
      if (channel.id === state.channelId) return;
      keyUp(state.activeInput, true);
      const code = channel.private ? $("#private-join-code").value : "";
      socket.emit("channel:join", { channelId: channel.id, code });
    });
    container.append(button);
  }
}
function renderStations() {
  $("#station-count").textContent = String(state.stations.length);
  const list = $("#station-list");
  list.replaceChildren();
  if (!state.stations.length) {
    const item = document.createElement("li"); item.className = "muted"; item.textContent = "Aucune station"; list.append(item); return;
  }
  for (const station of state.stations) {
    const item = document.createElement("li");
    item.textContent = `${station.callsign}${station.id === state.stationId ? " · vous" : ""} · ${station.wpm} WPM`;
    list.append(item);
  }
}
function resetReception() {
  timeline.replaceChildren(Object.assign(document.createElement("span"), { className: "muted", textContent: "Les impulsions reçues apparaîtront ici." }));
  $("#decoded-morse").textContent = "—"; $("#decoded-text").textContent = "—";
  $("#precision").textContent = "Précision —"; $("#effective-wpm").textContent = "Vitesse —";
}
function durationLabel(duration) {
  const label = document.createElement("span");
  label.className = "stage-duration";
  label.textContent = `${Math.round(duration)} ms`;
  return label;
}

function appendPulse({ gapBefore, mark, duration }) {
  if (timeline.querySelector(".muted")) timeline.replaceChildren();
  const step = document.createElement("span");
  step.className = "timeline-step";
  if (gapBefore && Object.hasOwn(silenceLabels, gapBefore.kind)) {
    const gap = document.createElement("span");
    const description = `${silenceLabels[gapBefore.kind]} · ${Math.round(gapBefore.duration)} ms`;
    gap.className = `silence ${gapBefore.kind}`;
    gap.title = description;
    gap.setAttribute("role", "img");
    gap.setAttribute("aria-label", description);
    const gapLabel = document.createElement("span");
    gapLabel.className = "silence-label";
    if (gapBefore.kind === "letter") gapLabel.textContent = "Lettre";
    if (gapBefore.kind === "word") gapLabel.textContent = "Mot";
    gapLabel.append(durationLabel(gapBefore.duration));
    gap.append(gapLabel);
    step.append(gap);
  }
  const dash = mark === "-";
  const pulse = document.createElement("span");
  const description = `${dash ? "Trait" : "Point"} · ${Math.round(duration)} ms`;
  pulse.className = dash ? "pulse dah" : "pulse";
  pulse.title = description;
  pulse.setAttribute("role", "img");
  pulse.setAttribute("aria-label", description);
  const segment = document.createElement("span");
  segment.className = "timeline-segment";
  const durationText = durationLabel(duration);
  durationText.setAttribute("aria-hidden", "true");
  segment.append(pulse, durationText);
  step.append(segment);
  timeline.append(step);
  while (timeline.children.length > 100) timeline.firstElementChild.remove();
  timeline.scrollLeft = timeline.scrollWidth;
}
function renderDecoded(event) {
  $("#decoded-morse").textContent = event.morse || event.pendingMorse || "—";
  $("#decoded-text").textContent = event.decoded || "—";
  $("#precision").textContent = `Précision ${event.precision ?? "—"}${event.precision !== null ? " %" : ""}`;
  $("#effective-wpm").textContent = `Vitesse ${event.effectiveWpm ?? "—"}${event.effectiveWpm !== null ? " WPM" : ""}`;
}
function addLog(event) {
  $("#empty-log")?.remove();
  const row = document.createElement("tr");
  const values = [
    new Date().toLocaleTimeString("fr-FR"), event.callsign, event.morse || "—", event.decoded || "�",
    `${event.effectiveWpm ?? "—"} WPM · ${event.precision ?? "—"} %`
  ];
  for (const value of values) { const cell = document.createElement("td"); cell.textContent = String(value); row.append(cell); }
  $("#log-body").prepend(row);
  while ($("#log-body").children.length > 100) $("#log-body").lastElementChild.remove();
}

socket.on("connect", () => {
  setConnection(true, "Serveur connecté");
  renderRace();
  const saved = (localStorage.getItem("morse-live-callsign") || "").trim();
  if (saved) { $("#callsign").value = saved; socket.emit("station:join", { callsign: saved }); }
  clearInterval(state.pingTimer);
  state.pingTimer = setInterval(() => {
    const start = performance.now();
    socket.timeout(2500).emit("station:ping", (error) => { if (!error) $("#rtt").textContent = String(Math.round(performance.now() - start)); });
  }, 3000);
});
socket.on("disconnect", () => {
  state.joined = false; state.channelId = null; state.sessionId = null; state.sequence = 0;
  state.transmitter = null;
  state.race = null;
  setConnection(false, "Reconnexion…");
  stopLocalKey();
  stopAllAudio();
  updateRaceClock(null);
  renderRace();
  clearInterval(state.pingTimer);
});
socket.on("station:session", (session) => { state.stationId = session.stationId; state.sessionId = session.sessionId; state.sequence = session.sequence; });
socket.on("station:joined", (station) => {
  state.joined = true; state.stationId = station.id; state.callsign = station.callsign; state.channelId = station.channelId;
  state.sessionId = station.sessionId; $("#header-callsign").textContent = station.callsign;
  socket.emit("station:settings", { wpm: settings.wpm }); renderRace();
});
socket.on("channel:list", (channels) => { state.channels = channels; renderChannels(); });
socket.on("station:list", (stations) => { state.stations = stations; renderStations(); });
socket.on("channel:status", (status) => {
  if (status.joined) {
    state.channelId = status.channelId;
    state.race = null;
    updateRaceClock(null);
    $("#race-decoded").textContent = "—";
    resetReception();
    renderRace();
  }
  if (status.channelId !== state.channelId) return;
  state.busy = status.busy; state.transmitter = status.transmitter;
  const channel = state.channels.find((item) => item.id === state.channelId);
  $("#channel-state").textContent = channel?.name || state.channelId;
  renderChannels(); updateKeyAvailability();
});
socket.on("transmission:start", (event) => {
  state.currentTransmission = event.transmissionId; $("#rx-callsign").textContent = event.stationId === state.stationId ? "Votre émission" : event.callsign;
  if (event.stationId === state.stationId) $("#wpm").disabled = true;
  if (event.stationId !== state.stationId) $("#rx-light").classList.add("active");
  resetReception();
});
socket.on("signal:state", playRemoteSignal);
socket.on("signal:pulse", appendPulse);
socket.on("signal:decoded", renderDecoded);
socket.on("transmission:end", (event) => {
  renderDecoded(event); addLog(event); $("#rx-light").classList.remove("active"); $("#rx-callsign").textContent = "En attente";
  const voice = state.remoteVoices.get(event.transmissionId); stopVoice(voice, state.audioContext?.currentTime || 0);
  state.remoteVoices.delete(event.transmissionId); state.audioTimelines.delete(event.transmissionId); state.currentTransmission = null;
  if (event.stationId === state.stationId) {
    if (state.keyEvent === "key:state") stopLocalKey();
  }
});
socket.on("race:state", (race) => {
  const previousPhase = state.race?.phase;
  state.race = race;
  if (race.phase !== previousPhase && race.phase === "countdown") {
    $("#race-decoded").textContent = "—";
    $("#race-level").value = race.level;
    if (racePlayer()) stopAllAudio();
  }
  if (state.keyEvent === "race:key" && (race.phase !== "active" || !racePlayer())) stopLocalKey();
  updateRaceClock(race.remainingMs);
  renderRace();
  if (race.phase === "active" && previousPhase !== "active" && racePlayer()) {
    $("#race").open = true;
    if (document.activeElement === document.body || document.activeElement?.closest("#race")) {
      $("#key").focus({ preventScroll: true });
    }
  }
});
socket.on("race:progress", ({ decoded, interrupted }) => {
  $("#race-decoded").textContent = decoded || "—";
  if (interrupted) {
    if (state.keyEvent === "race:key") stopLocalKey();
    showError("Essai interrompu. Relâchez le KEY et recommencez.");
  }
});
socket.on("protocol:error", (error) => {
  showError(`${error.code} · ${error.message}`);
  if (["KEY_ALREADY_DOWN", "KEY_ALREADY_UP", "INVALID_TIMESTAMP", "INVALID_DURATION", "TIMESTAMP_DRIFT", "SEQUENCE_GAP"].includes(error.code)) keyUp(state.activeInput, true);
});

$("#station-form").addEventListener("submit", (event) => {
  event.preventDefault(); const callsign = $("#callsign").value.trim().toUpperCase();
  localStorage.setItem("morse-live-callsign", callsign); socket.emit("station:join", { callsign });
});
$("#channel-private").addEventListener("change", (event) => { $("#channel-code").disabled = !event.target.checked; });
$("#channel-create-form").addEventListener("submit", (event) => {
  event.preventDefault(); const isPrivate = $("#channel-private").checked;
  socket.emit("channel:create", { name: $("#channel-name").value.trim(), private: isPrivate, code: isPrivate ? $("#channel-code").value : "" });
});
$("#race-join").addEventListener("click", () => {
  if (!socket.connected) return;
  keyUp(state.activeInput, true);
  socket.emit(racePlayer() ? "race:leave" : "race:join");
});
$("#race-start").addEventListener("click", () => {
  if (socket.connected) socket.emit("race:start", { level: $("#race-level").value });
});
$("#race-reset").addEventListener("click", () => {
  if (!socket.connected) return;
  keyUp(state.activeInput, true);
  socket.emit("race:reset");
  $("#key").focus({ preventScroll: true });
});
const keyButton = $("#key");
keyButton.addEventListener("pointerdown", (event) => { if (event.button !== 0) return; event.preventDefault(); keyButton.setPointerCapture(event.pointerId); keyDown(`pointer:${event.pointerId}`); });
keyButton.addEventListener("pointerup", (event) => keyUp(`pointer:${event.pointerId}`));
keyButton.addEventListener("pointercancel", (event) => keyUp(`pointer:${event.pointerId}`, true));
keyButton.addEventListener("lostpointercapture", () => keyUp(state.activeInput, true));
document.addEventListener("keydown", (event) => { if (event.code === "Space" && !typingTarget()) { event.preventDefault(); if (!event.repeat) keyDown("keyboard"); } });
document.addEventListener("keyup", (event) => { if (event.code === "Space" && state.activeInput === "keyboard") { event.preventDefault(); keyUp("keyboard"); } });
window.addEventListener("blur", () => keyUp(state.activeInput, true));
document.addEventListener("visibilitychange", () => { if (document.hidden) keyUp(state.activeInput, true); });
window.addEventListener("pagehide", () => { keyUp(state.activeInput, true); stopAllAudio(); });
$("#audio-unlock").addEventListener("click", () => { stopAllAudio(); ensureAudio(); });
$("#real-listening").addEventListener("change", (event) => {
  document.body.classList.toggle("real-listening", event.target.checked);
  if (!event.target.checked) timeline.scrollLeft = timeline.scrollWidth;
});
$("#clear-log").addEventListener("click", () => { $("#log-body").replaceChildren(Object.assign(document.createElement("tr"), { id: "empty-log" })); const cell = document.createElement("td"); cell.colSpan = 5; cell.className = "muted"; cell.textContent = "Aucune transmission reçue."; $("#empty-log").append(cell); });

for (const name of ["wpm", "tone", "volume", "jitter"]) {
  const input = $(`#${name}`); input.value = settings[name]; $(`#${name}-value`).textContent = String(settings[name]);
  input.addEventListener("input", () => { settings[name] = Number(input.value); $(`#${name}-value`).textContent = input.value; localStorage.setItem(`morse-live-${name}`, input.value); if (name === "wpm" && state.joined) socket.emit("station:settings", { wpm: settings.wpm }); });
}
$("#sound-enabled").checked = settings.sound;
$("#sound-enabled").addEventListener("change", (event) => { settings.sound = event.target.checked; localStorage.setItem("morse-live-sound", String(settings.sound)); if (!settings.sound) stopAllAudio(); else ensureAudio(); });

const savedTheme = localStorage.getItem("morse-live-theme");
themeSelect.value = savedTheme === "custom" || Object.hasOwn(stationThemes, savedTheme) ? savedTheme : "atelier";
applyStationTheme();
themeSelect.addEventListener("change", () => {
  localStorage.setItem("morse-live-theme", themeSelect.value);
  applyStationTheme();
});
if (location.hash === "#station-appearance") appearancePanel.open = true;
accentInput.addEventListener("input", () => {
  customAccent = accentInput.value;
  themeSelect.value = "custom";
  localStorage.setItem("morse-live-custom-accent", customAccent);
  localStorage.setItem("morse-live-theme", themeSelect.value);
  applyStationTheme();
});
function applyDisplayControl(control) {
  const value = control.type === "checkbox" ? control.checked : control.value;
  document.documentElement.setAttribute(`data-${control.id}`, value);
}

for (const control of displayControls) {
  const storageKey = `morse-live-${control.id}`;
  const saved = localStorage.getItem(storageKey);

  if (control.type === "checkbox") {
    if (saved === "true" || saved === "false") control.checked = saved === "true";
  } else if ([...control.options].some((option) => option.value === saved)) {
    control.value = saved;
  } else if (control.id === "rx-size" && localStorage.getItem("morse-live-rx-large") === "true") {
    control.value = "large";
  }

  applyDisplayControl(control);
  control.addEventListener("change", () => {
    applyDisplayControl(control);
    localStorage.setItem(storageKey, control.type === "checkbox" ? control.checked : control.value);
    if (control.id.startsWith("rx-")) timeline.scrollLeft = timeline.scrollWidth;
  });
}

$("#reset-display").addEventListener("click", () => {
  localStorage.removeItem("morse-live-theme");
  localStorage.removeItem("morse-live-custom-accent");
  localStorage.removeItem("morse-live-rx-large");
  themeSelect.value = "atelier";
  customAccent = stationThemes.atelier;
  applyStationTheme();
  for (const control of displayControls) {
    if (control.type === "checkbox") control.checked = control.defaultChecked;
    else control.selectedIndex = 0;
    localStorage.removeItem(`morse-live-${control.id}`);
    applyDisplayControl(control);
  }
  timeline.scrollLeft = timeline.scrollWidth;
});
renderRace();
