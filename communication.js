import { bindMobileKeySettings, bindMorseKey, createKeySender, startKeyTone, stopKeyTone } from "./live-key.js";
import { createMorseTimeline } from "./live-timeline.js";
import { bindChannelInvite } from "./live-invite.js";

const socket = window.io({ reconnection: true, reconnectionDelay: 500, timeout: 5000 });
const sendKey = createKeySender(socket, "key:state");
const $ = (selector) => document.querySelector(selector);
bindChannelInvite(socket, $("#channel-invite"));
bindMobileKeySettings($("#mobile-key-settings"));
const state = {
  stationId: null, callsign: "", joined: false,
  channelId: null, channels: [], stations: [], busy: true, transmitter: null,
  currentTransmission: null, audioContext: null,
  localVoice: null, remoteVoices: new Map(), audioTimelines: new Map(), pingTimer: null,
  recording: null, lastReception: null, replay: null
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
const themeSelect = $("#station-theme");
const appearancePanel = $("#station-appearance");
const accentInput = $("#station-accent");
const timeline = $("#timeline");
const rxScope = $("#rx-scope");
const rxCursor = $("#rx-cursor");
const receptionTimeline = createMorseTimeline(timeline, "Les impulsions reçues apparaîtront ici.");
const replayTrack = $("#replay-timeline");
const replayTimeline = createMorseTimeline(replayTrack, "");
const replayButton = $("#rx-replay");
const replayStatus = $("#rx-replay-status");
const receiver = $("#receiver");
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
  const available = socket.connected && state.joined && state.channelId && (!state.busy || ownTransmission);
  $("#key").disabled = !available;
  const badge = $("#busy-label");
  if (!socket.connected) {
    badge.dataset.status = "offline";
    badge.textContent = "Hors ligne";
  } else if (!state.channelId) {
    badge.dataset.status = "offline";
    badge.textContent = "Rejoignez un canal";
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
  return startKeyTone(ensureAudio(), settings, startAt);
}
function stopAllAudio() {
  stopKeyTone(state.localVoice);
  state.localVoice = null;
  for (const voice of state.remoteVoices.values()) stopKeyTone(voice);
  state.remoteVoices.clear();
  state.audioTimelines.clear();
  if (state.replay) {
    stopKeyTone(state.replay.voice);
    state.replay.voice = null;
  }
}
function playRemoteSignal(event) {
  if (!settings.sound || event.stationId === state.stationId) return;
  const context = ensureAudio();
  let timeline = state.audioTimelines.get(event.transmissionId);
  if (!timeline) {
    timeline = { senderOrigin: event.timestamp, audioOrigin: context.currentTime + settings.jitter / 1000 };
    state.audioTimelines.set(event.transmissionId, timeline);
  }
  const scheduled = event.forced ? context.currentTime : Math.max(context.currentTime + 0.004, timeline.audioOrigin + (event.timestamp - timeline.senderOrigin) / 1000);
  if (event.state === 1) {
    const old = state.remoteVoices.get(event.transmissionId);
    stopKeyTone(old);
    state.remoteVoices.set(event.transmissionId, createVoice(scheduled));
  } else {
    stopKeyTone(state.remoteVoices.get(event.transmissionId), scheduled);
    state.remoteVoices.delete(event.transmissionId);
  }
}

const radioKey = bindMorseKey($("#key"), {
  onPress() {
    stopReplay();
    sendKey(1);
    if (settings.sound) state.localVoice = createVoice();
    $("#tx-light").classList.add("active");
  },
  onRelease(send) {
    if (send) sendKey(0);
    stopKeyTone(state.localVoice);
    state.localVoice = null;
    $("#tx-light").classList.remove("active");
  }
});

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
      radioKey.release();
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
  receptionTimeline.reset();
  rxScope.removeAttribute("data-signal");
  updateRxCursor();
  $("#decoded-morse").textContent = "—"; $("#decoded-text").textContent = "—";
  $("#precision").textContent = "Précision —"; $("#effective-wpm").textContent = "Vitesse —";
}
function updateRxCursor() {
  if (state.replay) {
    updateReplayCursor();
    return;
  }
  const pulse = timeline.lastElementChild?.querySelector(".pulse");
  const scope = rxScope.getBoundingClientRect();
  const target = pulse ? pulse.getBoundingClientRect().right - scope.left : 10;
  positionRxCursor(pulse || rxScope.hasAttribute("data-signal") ? target : -1, scope.width);
}
function positionRxCursor(target, width) {
  const visible = target > 0 && target <= width + 1;
  rxCursor.hidden = !visible;
  if (visible) rxCursor.style.setProperty("--rx-cursor-x", `${Math.min(width - 1, target)}px`);
}

function updateReplayButton() {
  replayButton.disabled = !state.lastReception || Boolean(state.currentTransmission);
  replayButton.textContent = state.replay ? "Arrêter la réécoute" : "Réécouter";
}

function stopReplay(message = "") {
  const replay = state.replay;
  if (!replay) return;
  cancelAnimationFrame(replay.frame);
  stopKeyTone(replay.voice);
  state.replay = null;
  receiver.removeAttribute("data-replaying");
  rxScope.removeAttribute("data-signal");
  replayTrack.hidden = true;
  timeline.hidden = false;
  replayStatus.textContent = message;
  updateReplayButton();
  updateRxCursor();
}

function updateReplayCursor() {
  const { segment, fraction } = state.replay;
  if (!segment || !rxScope.clientWidth) {
    rxCursor.hidden = true;
    return;
  }
  const scope = rxScope.getBoundingClientRect();
  const bounds = segment.getBoundingClientRect();
  const x = bounds.left + bounds.width * fraction - scope.left;
  const overflow = Math.max(0, x - scope.width + 14);
  const previousScroll = replayTrack.scrollLeft;
  if (overflow) replayTrack.scrollLeft += overflow;
  positionRxCursor(x - (replayTrack.scrollLeft - previousScroll), scope.width);
}

function replayFrame(now) {
  const replay = state.replay;
  if (!replay) return;
  while (now >= replay.endsAt || !replay.step) {
    stopKeyTone(replay.voice);
    replay.voice = null;
    replay.mark?.removeAttribute("data-playing");
    const pulse = replay.pulses[replay.index++];
    if (!pulse) {
      stopReplay("Réécoute terminée.");
      return;
    }
    replay.step = replayTimeline.appendPulse(pulse, { follow: false });
    replay.mark = replay.step.querySelector(".pulse");
    replay.silence = replay.step.querySelector(".silence");
    replay.startsAt = replay.endsAt;
    replay.marksAt = replay.startsAt + (pulse.gapBefore?.duration ?? 0);
    replay.endsAt = replay.marksAt + pulse.duration;
  }

  const sounding = now >= replay.marksAt;
  if (sounding && !replay.voice) replay.voice = createVoice();
  replay.mark.toggleAttribute("data-playing", sounding);
  rxScope.toggleAttribute("data-signal", sounding);
  replay.segment = sounding ? replay.mark : replay.silence;
  const fraction = sounding ? (now - replay.marksAt) / (replay.endsAt - replay.marksAt)
    : (now - replay.startsAt) / (replay.marksAt - replay.startsAt);
  replay.fraction = Math.max(0, Math.min(1, fraction));
  updateReplayCursor();
  replay.frame = requestAnimationFrame(replayFrame);
}

function resetReplay() {
  stopReplay();
  state.recording = null;
  state.lastReception = null;
  replayStatus.textContent = "";
  updateReplayButton();
}

timeline.addEventListener("scroll", updateRxCursor, { passive: true });
new ResizeObserver(updateRxCursor).observe(rxScope);
replayButton.addEventListener("click", () => {
  if (state.replay) {
    stopReplay("Réécoute arrêtée.");
    return;
  }
  if (!state.lastReception || state.currentTransmission) return;
  if (settings.sound) ensureAudio();
  const { callsign, pulses } = state.lastReception;
  state.replay = { pulses, index: 0, endsAt: performance.now(), frame: null, voice: null };
  replayTrack.replaceChildren();
  replayTrack.scrollLeft = 0;
  timeline.hidden = true;
  replayTrack.hidden = false;
  receiver.setAttribute("data-replaying", "");
  replayStatus.textContent = `Réécoute de ${callsign}`;
  updateReplayButton();
  replayFrame(performance.now());
});

function renderDecoded(event) {
  $("#decoded-morse").textContent = event.morse || event.pendingMorse || "—";
  const output = $("#decoded-text");
  const decoded = event.decoded || "—";
  if (decoded !== output.textContent) {
    if (event.decoded) {
      const last = document.createElement("span");
      last.className = "rx-last-letter";
      last.textContent = decoded.slice(-1);
      output.replaceChildren(decoded.slice(0, -1), last);
    } else output.textContent = decoded;
  }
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
  const saved = (localStorage.getItem("morse-live-callsign") || "").trim();
  if (saved) { $("#callsign").value = saved; socket.emit("station:join", { callsign: saved }); }
  clearInterval(state.pingTimer);
  state.pingTimer = setInterval(() => {
    const start = performance.now();
    socket.timeout(2500).emit("station:ping", (error) => { if (!error) $("#rtt").textContent = String(Math.round(performance.now() - start)); });
  }, 3000);
});
socket.on("disconnect", () => {
  state.joined = false; state.channelId = null; state.stationId = null;
  state.transmitter = null;
  state.currentTransmission = null;
  resetReplay();
  $("#wpm").disabled = false;
  setConnection(false, "Reconnexion…");
  radioKey.cancel();
  stopAllAudio();
  rxScope.removeAttribute("data-signal");
  updateRxCursor();
  clearInterval(state.pingTimer);
});
socket.on("station:joined", (station) => {
  state.joined = true; state.stationId = station.id; state.callsign = station.callsign; state.channelId = station.channelId;
  $("#header-callsign").textContent = station.callsign;
  socket.emit("station:settings", { wpm: settings.wpm }); updateKeyAvailability();
});
socket.on("channel:list", (channels) => { state.channels = channels; renderChannels(); });
socket.on("station:list", (stations) => { state.stations = stations; renderStations(); });
socket.on("channel:status", (status) => {
  if (status.joined) {
    state.channelId = status.channelId;
    state.currentTransmission = null;
    resetReplay();
    resetReception();
  }
  if (status.channelId !== state.channelId) return;
  state.busy = status.busy; state.transmitter = status.transmitter;
  const channel = state.channels.find((item) => item.id === state.channelId);
  $("#channel-state").textContent = channel?.name || state.channelId;
  renderChannels(); updateKeyAvailability();
});
socket.on("transmission:start", (event) => {
  stopReplay();
  replayStatus.textContent = "";
  state.currentTransmission = event.transmissionId; $("#rx-callsign").textContent = event.stationId === state.stationId ? "Votre émission" : event.callsign;
  state.recording = event.stationId === state.stationId ? null : { id: event.transmissionId, callsign: event.callsign, pulses: [] };
  updateReplayButton();
  if (event.stationId === state.stationId) $("#wpm").disabled = true;
  if (event.stationId !== state.stationId) $("#rx-light").classList.add("active");
  resetReception();
});
socket.on("signal:state", (event) => {
  rxScope.toggleAttribute("data-signal", event.state === 1 && !event.forced);
  updateRxCursor();
  playRemoteSignal(event);
});
socket.on("signal:pulse", (pulse) => {
  if (state.recording?.id === pulse.transmissionId) state.recording.pulses.push(pulse);
  receptionTimeline.appendPulse(pulse);
  updateRxCursor();
});
socket.on("signal:decoded", renderDecoded);
socket.on("transmission:end", (event) => {
  renderDecoded(event); addLog(event); $("#rx-light").classList.remove("active"); $("#rx-callsign").textContent = "En attente";
  rxScope.removeAttribute("data-signal");
  updateRxCursor();
  const voice = state.remoteVoices.get(event.transmissionId); stopKeyTone(voice);
  state.remoteVoices.delete(event.transmissionId); state.audioTimelines.delete(event.transmissionId); state.currentTransmission = null;
  if (state.recording?.id === event.transmissionId && state.recording.pulses.length) state.lastReception = state.recording;
  state.recording = null;
  updateReplayButton();
  if (event.stationId === state.stationId) {
    $("#wpm").disabled = false;
    radioKey.cancel();
  }
});
socket.on("protocol:error", (error) => {
  showError(`${error.code} · ${error.message}`);
  if (["KEY_ALREADY_DOWN", "KEY_ALREADY_UP", "INVALID_TIMESTAMP", "INVALID_DURATION", "TIMESTAMP_DRIFT", "SEQUENCE_GAP"].includes(error.code)) radioKey.release();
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
window.addEventListener("pagehide", () => { stopReplay(); stopAllAudio(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) stopReplay(); });
$("#audio-unlock").addEventListener("click", () => { stopAllAudio(); ensureAudio(); });
$("#real-listening").addEventListener("change", (event) => {
  document.body.classList.toggle("real-listening", event.target.checked);
  if (!event.target.checked) timeline.scrollLeft = timeline.scrollWidth;
  updateRxCursor();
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
    if (control.id.startsWith("rx-")) {
      timeline.scrollLeft = timeline.scrollWidth;
      updateRxCursor();
    }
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
  updateRxCursor();
});
updateKeyAvailability();
