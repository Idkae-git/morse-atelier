import { bindMorseKey, createKeySender, startKeyTone, stopKeyTone } from "./live-key.js";
import { createMorseTimeline } from "./live-timeline.js";

const socket = window.io({ reconnection: true, reconnectionDelay: 500, timeout: 5000 });
const sendKey = createKeySender(socket, "race:key");
const $ = (selector) => document.querySelector(selector);
const keyButton = $("#key");
const level = $("#race-level");
const channelSelect = $("#channel-select");
const wpmInput = $("#wpm");
const soundInput = $("#sound-enabled");
const scoreboard = $("#race-players");
const startLights = [...$("#race-lights").children];
const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
const personalTimeline = createMorseTimeline($("#race-timeline"), "Les points et les traits s’affichent ici.");
const state = {
  stationId: null,
  channelId: null,
  channels: [],
  race: null,
  clockTimer: null,
  startTimer: null,
  dismissedResult: false,
  audio: null,
  voice: null
};
const tone = Number(localStorage.getItem("morse-live-tone")) || 600;
const volume = Number(localStorage.getItem("morse-live-volume") ?? 35);
wpmInput.value = localStorage.getItem("morse-live-wpm") || "12";
$("#wpm-value").textContent = wpmInput.value;
soundInput.checked = localStorage.getItem("morse-live-sound") !== "false";

const gameKey = bindMorseKey(keyButton, {
  onPress() {
    sendKey(1);
    if (!soundInput.checked) return;
    state.audio ??= new AudioContext();
    if (state.audio.state === "suspended") state.audio.resume().catch(() => {});
    state.voice = startKeyTone(state.audio, { tone, volume });
  },
  onRelease(send) {
    if (send) sendKey(0);
    stopKeyTone(state.voice);
    state.voice = null;
  }
});

function isPlayer() {
  return state.race?.players.some((player) => player.id === state.stationId) ?? false;
}

function showError(message) {
  $("#alert").textContent = message;
  $("#alert").hidden = false;
  clearTimeout(showError.timer);
  showError.timer = setTimeout(() => { $("#alert").hidden = true; }, 6000);
}

function renderChannels(selection = channelSelect.value) {
  channelSelect.replaceChildren(...state.channels.map((channel) => {
    const option = document.createElement("option");
    option.value = channel.id;
    option.textContent = channel.private ? `${channel.name} · privé` : channel.name;
    return option;
  }));
  const selected = state.channels.find((channel) => channel.id === selection)
    ?? state.channels.find((channel) => channel.id === state.channelId);
  if (selected) channelSelect.value = selected.id;
  const current = state.channels.find((channel) => channel.id === state.channelId);
  $("#channel-state").textContent = current?.name ?? (state.channelId || "Hors canal");
  updateChannelForm();
}

function updateChannelForm() {
  const hasSelection = socket.connected && state.stationId && channelSelect.value;
  const isChange = hasSelection && channelSelect.value !== state.channelId;
  const needsCode = isChange && state.channels.some((channel) => channel.id === channelSelect.value && channel.private);
  channelSelect.disabled = !hasSelection;
  $("#channel-join").disabled = !isChange;
  $("#channel-create").disabled = !(socket.connected && state.stationId);
  $("#channel-password").hidden = !needsCode;
  $("#channel-code").required = Boolean(needsCode);
}

function renderRace() {
  const race = state.race;
  const players = race?.players ?? [];
  const phase = race?.phase ?? "waiting";
  const playing = isPlayer();
  const inRound = phase === "active" || phase === "countdown";
  const joined = socket.connected && state.stationId && state.channelId;
  const canStart = joined && playing && !inRound && players.length >= 2;
  const canSend = joined && playing && phase === "active";
  const result = phase === "finished" ? race.result : null;
  const join = $("#race-join");
  join.disabled = !joined || (inRound && !playing);
  join.textContent = playing ? "Quitter la course" : "Rejoindre la course";
  level.disabled = !canStart;
  const start = $("#race-start");
  start.disabled = !canStart;
  start.hidden = Boolean(result);
  $("#race-replay").disabled = !canStart;
  $("#race-reset").disabled = !canSend;
  $("#race-dock-reset").disabled = !canSend;
  wpmInput.disabled = playing && inRound;
  $("#callsign").readOnly = playing && inRound;
  $("#station-enter").disabled = !socket.connected || (playing && inRound);
  keyButton.disabled = !canSend;
  document.body.toggleAttribute("data-driving", Boolean(joined && playing && inRound));
  document.body.toggleAttribute("data-result-dock", Boolean(joined && playing && result && !state.dismissedResult));
  $("#race-badge").textContent = players.length;
  $("#race-empty").hidden = players.length > 0;
  const board = $("#race-board");
  board.dataset.phase = phase;
  board.toggleAttribute("data-win", phase === "finished" && race.result?.stationId === state.stationId);
  $("#race-phase").textContent = {
    waiting: "En attente", countdown: "Départ imminent", active: playing ? "Partez !" : "En course", finished: "Résultat"
  }[phase];
  $("#race-countdown").hidden = phase !== "countdown";
  $("#race-target-field").hidden = phase === "countdown";
  $("#race-target").textContent = race?.target ?? "—";
  if (phase === "countdown") $("#race-dock-label").textContent = "Préparez-vous";
  else $("#race-dock-target").textContent = race?.target ?? "—";

  const statuses = {
    waiting: players.length < 2 ? "En attente d’au moins deux joueurs." : "Choisissez un niveau pour lancer la manche.",
    countdown: "Préparez-vous. La cible sera révélée au départ.",
    active: playing ? "Partez ! Utilisez le KEY pour envoyer la cible." : "Manche en cours. Vous pourrez rejoindre la suivante."
  };
  let message = statuses[phase];
  if (!joined) message = "Entrez votre indicatif pour jouer.";
  else if (result) {
    if (result.reason === "winner") {
      const time = formatRaceTime(result.elapsedMs);
      message = result.stationId === state.stationId
        ? `Vous gagnez en ${time} !`
        : `${result.callsign} gagne en ${time}.`;
    } else {
      message = result.reason === "players_left" ? "Manche arrêtée faute de joueurs." : "Temps écoulé. Aucun envoi correct.";
    }
  }
  $("#race-status").textContent = message;
  $("#race-status").classList.toggle("is-announcement", Boolean(result));
  renderResult(result);
  renderStandings(players, result?.stationId);
}

function formatRaceTime(elapsedMs) {
  return `${(elapsedMs / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} s`;
}

function renderResult(result) {
  $("#race-result").hidden = !result;
  if (!result) return;
  const won = result.reason === "winner";
  $("#race-result-label").textContent = won ? "Gagnant" : "Résultat";
  $("#race-result-name").textContent = won ? result.callsign : "Aucun gagnant";
  $("#race-result-timing").hidden = !won;
  $("#race-result-time").textContent = won ? formatRaceTime(result.elapsedMs) : "";
}

function renderStandings(players, winnerId) {
  const animate = motion.matches;
  const previous = new Map([...scoreboard.children].map((row) => [row.dataset.player, {
    wins: Number(row.dataset.wins),
    top: animate ? row.getBoundingClientRect().top : 0
  }]));
  const rankedPlayers = [...players].sort((a, b) => b.wins - a.wins);
  const rows = rankedPlayers.map((player) => {
    const item = document.createElement("li");
    item.className = "race-player";
    item.dataset.player = player.id;
    item.dataset.wins = player.wins;
    if (winnerId === player.id) item.dataset.winner = "";
    const name = document.createElement("span");
    name.textContent = player.callsign + (player.id === state.stationId ? " · vous" : "");
    const score = document.createElement("span");
    score.textContent = `${player.wins} victoire${player.wins > 1 ? "s" : ""}`;
    const last = previous.get(player.id);
    if (last && last.wins < player.wins) score.className = "race-score-up";
    item.append(name, score);
    return item;
  });
  scoreboard.replaceChildren(...rows);
  if (!animate) return;
  for (const row of rows) {
    const last = previous.get(row.dataset.player);
    if (!last) continue;
    const shift = last.top - row.getBoundingClientRect().top;
    if (shift) row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], {
      duration: 280, easing: "ease-out"
    });
  }
}

function resetAttempt() {
  $("#race-decoded").textContent = "—";
  personalTimeline.reset();
}

function updateClock(remainingMs) {
  clearInterval(state.clockTimer);
  const clock = $("#race-clock");
  const count = $("#race-count-number");
  const countdown = state.race?.phase === "countdown";
  clock.hidden = !Number.isFinite(remainingMs) || countdown;
  if (!countdown) count.replaceChildren();
  if (!Number.isFinite(remainingMs)) return;
  const deadline = performance.now() + remainingMs;
  const tick = () => {
    const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
    if (countdown) {
      $("#race-dock-target").textContent = `Départ dans ${seconds} s`;
      if (count.textContent !== String(seconds)) {
        const digit = document.createElement("span");
        digit.textContent = seconds;
        count.replaceChildren(digit);
        const litCount = Math.max(0, 4 - seconds);
        startLights.forEach((light, index) => light.classList.toggle("lit", index < litCount));
      }
    } else {
      clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    }
    if (!seconds) clearInterval(state.clockTimer);
  };
  tick();
  if (remainingMs > 0) state.clockTimer = setInterval(tick, 150);
}

function showStartBanner(show = false) {
  clearTimeout(state.startTimer);
  const banner = $("#race-go");
  const dockLabel = $("#race-dock-label");
  banner.hidden = !show;
  dockLabel.textContent = show ? "PARTEZ !" : "À envoyer";
  document.body.toggleAttribute("data-go", show);
  if (show) state.startTimer = setTimeout(showStartBanner, 930);
}

function sendWpm() {
  if (socket.connected && state.stationId) socket.emit("station:settings", { wpm: Number(wpmInput.value) });
}

socket.on("connect", () => {
  $("#connection-light").classList.add("online");
  $("#connection-status").textContent = "Serveur connecté";
  updateChannelForm();
  renderRace();
  const callsign = (localStorage.getItem("morse-live-callsign") || "").trim();
  if (callsign) {
    $("#callsign").value = callsign;
    socket.emit("station:join", { callsign });
  }
});
socket.on("disconnect", () => {
  state.stationId = null;
  state.channelId = null;
  state.channels = [];
  state.race = null;
  state.dismissedResult = false;
  gameKey.cancel();
  showStartBanner();
  resetAttempt();
  $("#connection-light").classList.remove("online");
  $("#connection-status").textContent = "Reconnexion…";
  updateClock(null);
  renderChannels();
  renderRace();
});
socket.on("station:joined", (station) => {
  state.stationId = station.id;
  state.channelId = station.channelId;
  localStorage.setItem("morse-live-callsign", station.callsign);
  sendWpm();
  renderChannels(station.channelId);
  renderRace();
});
socket.on("channel:list", (channels) => {
  state.channels = channels;
  renderChannels();
});
socket.on("channel:status", (status) => {
  if (!status.joined) return;
  state.channelId = status.channelId;
  state.race = null;
  state.dismissedResult = false;
  gameKey.cancel();
  showStartBanner();
  resetAttempt();
  $("#channel-code").value = "";
  updateClock(null);
  renderChannels(status.channelId);
  renderRace();
});
socket.on("race:state", (race) => {
  const previousPhase = state.race?.phase;
  const wasPlayer = isPlayer();
  state.race = race;
  const playing = isPlayer();
  if (race.phase !== previousPhase && race.phase === "countdown") {
    resetAttempt();
    level.value = race.level;
  }
  if (wasPlayer !== playing) resetAttempt();
  if (race.phase !== previousPhase) {
    state.dismissedResult = false;
    showStartBanner(race.phase === "active");
  }
  if (race.phase !== "active" || !playing) gameKey.cancel();
  updateClock(race.remainingMs);
  renderRace();
  if (race.phase === "active" && previousPhase !== "active" && playing &&
    !document.activeElement?.matches("input:not([readonly]):enabled, textarea:enabled, select:enabled, [contenteditable=true]")) {
    keyButton.focus({ preventScroll: true });
  }
});
socket.on("race:pulse", personalTimeline.appendPulse);
socket.on("race:progress", ({ decoded, interrupted }) => {
  if (decoded) $("#race-decoded").textContent = decoded;
  else resetAttempt();
  if (interrupted) {
    gameKey.cancel();
    showError("Essai interrompu. Relâchez le KEY et recommencez.");
  }
});
socket.on("protocol:error", ({ code, message }) => {
  showError(message);
  if (["KEY_ALREADY_DOWN", "KEY_ALREADY_UP", "INVALID_TIMESTAMP", "INVALID_DURATION", "TIMESTAMP_DRIFT", "SEQUENCE_GAP"].includes(code)) {
    gameKey.release();
  }
});

$("#station-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (socket.connected) socket.emit("station:join", { callsign: $("#callsign").value.trim().toUpperCase() });
});
channelSelect.addEventListener("change", updateChannelForm);
$("#channel-form").addEventListener("submit", (event) => {
  event.preventDefault();
  gameKey.release();
  if (socket.connected) {
    socket.emit("channel:join", { channelId: channelSelect.value, code: $("#channel-password").hidden ? "" : $("#channel-code").value });
  }
});
$("#channel-create-form").addEventListener("submit", (event) => {
  event.preventDefault();
  gameKey.release();
  if (socket.connected) {
    socket.emit("channel:create", { name: $("#new-channel-name").value.trim(), private: true, code: $("#new-channel-code").value });
  }
});
$("#race-join").addEventListener("click", () => {
  gameKey.release();
  if (socket.connected) socket.emit(isPlayer() ? "race:leave" : "race:join");
});
function startRace() {
  if (socket.connected) socket.emit("race:start", { level: level.value });
}
$("#race-start").addEventListener("click", startRace);
$("#race-replay").addEventListener("click", startRace);
$("#race-result-close").addEventListener("click", () => {
  state.dismissedResult = true;
  document.body.removeAttribute("data-result-dock");
});
function resetRaceAttempt() {
  gameKey.release();
  if (socket.connected) socket.emit("race:reset");
  keyButton.focus({ preventScroll: true });
}
$("#race-reset").addEventListener("click", resetRaceAttempt);
$("#race-dock-reset").addEventListener("click", resetRaceAttempt);
wpmInput.addEventListener("input", () => {
  $("#wpm-value").textContent = wpmInput.value;
  localStorage.setItem("morse-live-wpm", wpmInput.value);
  sendWpm();
});
soundInput.addEventListener("change", () => {
  localStorage.setItem("morse-live-sound", String(soundInput.checked));
  if (!soundInput.checked) stopKeyTone(state.voice);
});
