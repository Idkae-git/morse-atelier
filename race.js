import { bindMobileKeySettings, bindMorseKey, createKeySender, startKeyTone, stopKeyTone } from "./live-key.js";
import { createMorseTimeline } from "./live-timeline.js";
import { bindChannelInvite } from "./live-invite.js";
import { createSoloRace } from "./solo-race.js";

const socket = window.io({ reconnection: true, reconnectionDelay: 500, timeout: 5000 });
const sendKey = createKeySender(socket, "race:key");
const $ = (selector) => document.querySelector(selector);
bindChannelInvite(socket, $("#channel-invite"));
bindMobileKeySettings($("#mobile-key-settings"));
const keyButton = $("#key");
const level = $("#race-level");
const mode = $("#race-mode");
const formatInputs = [...mode.querySelectorAll("input[type=radio]")];
const channelSelect = $("#channel-select");
const wpmInput = $("#wpm");
const audioSettings = window.morseAudio;
const settings = audioSettings.settings;
const scoreboard = $("#race-players");
const startLights = [...$("#race-lights").children];
const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
const personalTimeline = createMorseTimeline($("#race-timeline"), "Les points et les traits s’affichent ici.");
const state = {
  stationId: null,
  channelId: null,
  channels: [],
  race: null,
  soloMode: false,
  solo: null,
  listener: {},
  clockTimer: null,
  startTimer: null,
  dismissedResult: false,
  review: null,
  audio: null,
  voice: null
};
const soloRace = createSoloRace({
  onState(race) {
    const previous = state.solo;
    state.solo = race;
    updateMatchView(race, previous);
  },
  onPulse: personalTimeline.appendPulse,
  onProgress: renderProgress,
  onReview: showReview
});
wpmInput.value = localStorage.getItem("morse-race-wpm") || localStorage.getItem("morse-live-wpm") || "12";
localStorage.setItem("morse-race-wpm", wpmInput.value);
$("#wpm-value").textContent = wpmInput.value;

const gameKey = bindMorseKey(keyButton, {
  getWpm: () => Number(wpmInput.value),
  prepare() { if (settings.sound) state.audio ??= new AudioContext(); },
  onPress() {
    if (state.soloMode) soloRace.key(true);
    else sendKey(1);
    if (!settings.sound) return;
    state.audio ??= new AudioContext();
    if (state.audio.state === "suspended") state.audio.resume().catch(() => {});
    state.voice = startKeyTone(state.audio, settings);
  },
  onRelease(send) {
    if (send && state.soloMode) soloRace.key(false);
    else if (send) sendKey(0);
    stopKeyTone(state.voice);
    state.voice = null;
  }
});

function isPlayer() {
  return state.race?.players.some((player) => player.id === state.stationId) ?? false;
}

function currentRace() { return state.soloMode ? state.solo : state.race; }

function selectedFormat() { return mode.querySelector("input:checked")?.value ?? "single"; }

function selectFormat(format) {
  const radio = formatInputs.find((input) => input.value === format);
  if (radio) radio.checked = true;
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
  const solo = state.soloMode;
  const race = currentRace();
  const players = race?.players ?? [];
  const phase = race?.phase ?? "waiting";
  const playing = solo || isPlayer();
  const inRound = phase === "active" || phase === "countdown";
  const joined = solo || Boolean(socket.connected && state.stationId && state.channelId);
  const canConfigure = joined && playing && !inRound && (solo || players.length >= 2);
  const format = selectedFormat();
  const canStart = canConfigure && (solo || format !== "relay" || players.length === 2);
  const listening = race?.mode === "listen";
  const relay = race?.relay;
  const runner = relay && players.find(({ id }) => id === relay.runnerId)?.callsign;
  const myTurn = !relay || relay.runnerId === state.stationId;
  const canSend = joined && playing && !listening && myTurn && phase === "active";
  const result = phase === "finished" ? race.result : null;
  const series = race?.series;
  const continuing = series?.status === "playing";
  const join = $("#race-join");
  join.disabled = !joined || ((inRound || continuing) && !playing);
  join.toggleAttribute("data-join", !playing);
  join.textContent = playing ? "Quitter la course" : "Rejoindre la course";
  mode.disabled = inRound || continuing;
  level.disabled = inRound || continuing || (!solo && ["series", "relay"].includes(format));
  $("#play-solo").textContent = !solo && playing && (inRound || continuing) ? "Quitter la course · Solo" : "Chrono solo";
  const start = $("#race-start");
  start.disabled = !canStart;
  start.hidden = Boolean(result);
  start.textContent = solo ? "▶ Lancer le chrono" : ({
    series: "▶ Lancer la série", listen: "▶ Lancer le duel", relay: "▶ Lancer le relais", single: "▶ Lancer la manche"
  })[format];
  const replay = $("#race-replay");
  replay.disabled = !canStart;
  replay.textContent = continuing ? "▶ Manche suivante" : format === "series" && !solo ? "↻ Nouvelle série" : "↻ Rejouer";
  $("#race-reset").disabled = !canSend;
  $("#race-dock-reset").disabled = !canSend;
  wpmInput.disabled = playing && inRound;
  $("#callsign").readOnly = playing && inRound;
  $("#station-enter").disabled = !socket.connected || (playing && inRound);
  keyButton.disabled = !canSend;
  document.body.toggleAttribute("data-driving", Boolean(joined && playing && inRound && !listening));
  document.body.toggleAttribute("data-result-dock", Boolean(joined && playing && result && !state.dismissedResult));
  $("#race-badge").textContent = players.length;
  $("#race-empty").hidden = players.length > 0;
  $("#race-standings-title").textContent = series ? "Classement de la série" : "Joueurs";
  const seriesLabel = $("#race-series");
  seriesLabel.hidden = !series;
  if (series) seriesLabel.textContent = `Manche ${series.round} · ${series.goal} victoires`;
  const relayLabel = $("#race-relay");
  relayLabel.hidden = !relay;
  if (relay) relayLabel.textContent = `Relais ${relay.index + 1}/2 · ${runner ?? "—"}`;
  const best = $("#race-personal-best");
  best.hidden = !solo;
  if (solo) {
    const time = soloRace.best(level.value);
    best.textContent = time ? `Record sur cet exercice — ${formatRaceTime(time)}` : "Votre premier chrono deviendra votre record sur cet exercice.";
  }
  const board = $("#race-board");
  board.dataset.phase = phase;
  board.toggleAttribute("data-win", result?.reason === "solo_complete" || result?.reason === "relay_complete" ||
    (result?.reason === "winner" && result.stationId === state.stationId));
  $("#race-phase").textContent = {
    waiting: "En attente", countdown: "Départ imminent", active: playing ? "Partez !" : "En course", finished: "Résultat"
  }[phase];
  $("#race-countdown").hidden = phase !== "countdown";
  $("#race-target-field").hidden = phase === "countdown";
  $("#race-target-label").textContent = listening ? "Signal Morse" : relay ? `À envoyer par ${runner ?? "—"}` : "À envoyer";
  $("#race-target").textContent = race?.target ?? (listening && phase === "active" ? "Écoutez le signal" : "—");
  if (phase === "countdown") $("#race-dock-label").textContent = "Préparez-vous";
  else {
    $("#race-dock-target").textContent = race?.target ?? "—";
    if (relay && !document.body.hasAttribute("data-go")) $("#race-dock-label").textContent = myTurn ? "À vous d’envoyer" : `Au tour de ${runner}`;
  }
  $("#race-key-console").hidden = listening;
  $("#race-attempt").hidden = listening;
  $("#race-listening").hidden = !listening || !playing || !inRound;
  $("#race-answer-form").hidden = phase !== "active";

  const statuses = {
    waiting: solo ? "Choisissez le niveau et lancez le chrono." : players.length < 2
      ? "Il faut au moins deux joueurs inscrits dans ce salon." : "Le salon est prêt. Vous pouvez lancer la manche.",
    countdown: listening ? "Le signal arrive au départ. Activez le son pour l’entendre." : "Préparez-vous. La cible sera révélée au départ.",
    active: listening ? "Écoutez le signal, puis tapez votre réponse."
      : relay ? (playing && myTurn ? "À vous d’envoyer votre partie." : `Au tour de ${runner}.`)
        : playing ? "Partez ! Utilisez le KEY pour envoyer la cible." : series ? "Série en cours." : "Manche en cours. Vous pourrez rejoindre la suivante."
  };
  let message = statuses[phase];
  if (!joined) message = "Entrez votre indicatif pour jouer.";
  else if (!solo && !playing && !inRound && !result) message = "Cliquez sur « Rejoindre la course » pour participer.";
  else if (!inRound && !solo && format === "relay" && players.length > 2 && !result) {
    message = "Le relais se court à deux. Choisissez un autre format ou rejoignez un canal à deux.";
  } else if (result) {
    if (result.reason === "winner") {
      const time = formatRaceTime(result.elapsedMs);
      message = series?.status === "won" ? `${result.callsign} remporte la série.` : result.stationId === state.stationId
        ? `Vous gagnez en ${time} !`
        : `${result.callsign} gagne en ${time}.`;
    } else if (result.reason === "relay_complete") {
      message = `Relais terminé en ${formatRaceTime(result.elapsedMs)}.`;
    } else if (result.reason === "solo_complete") {
      message = `${result.record ? "Nouveau record" : "Cible envoyée"} en ${formatRaceTime(result.elapsedMs)}.`;
    } else {
      message = result.reason === "players_left" ? "Manche arrêtée faute de joueurs." : "Temps écoulé. Aucun envoi correct.";
    }
  }
  $("#race-status").textContent = message;
  $("#race-status").classList.toggle("is-announcement", Boolean(result));
  if (series?.status === "abandoned") $("#race-status").textContent = "Série arrêtée faute de joueurs.";
  renderResult(result, series);
  renderReview();
  renderStandings(players, result?.stationId);
}

function formatRaceTime(elapsedMs) {
  return `${(elapsedMs / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} s`;
}

function renderResult(result, series) {
  $("#race-result").hidden = !result;
  if (!result) return;
  const won = ["winner", "relay_complete", "solo_complete"].includes(result.reason);
  const abandoned = series?.status === "abandoned";
  const label = result.reason === "relay_complete" ? "Relais réussi" : result.reason === "solo_complete" ? "Chrono solo"
    : series?.status === "won" ? "Gagnant de la série" : abandoned ? "Série arrêtée" : won ? "Gagnant" : "Résultat";
  $("#race-result-label").textContent = label;
  $("#race-result-name").textContent = result.reason === "solo_complete"
    ? (result.record ? "Nouveau record" : `Record : ${formatRaceTime(result.previous)}`)
    : abandoned ? "Faute de joueurs" : won ? result.callsign : "Aucun gagnant";
  $("#race-result-timing").hidden = abandoned || !won;
  $("#race-result-time").textContent = won ? formatRaceTime(result.elapsedMs) : "";
}

function renderReview() {
  const review = state.review;
  $("#race-review").hidden = !review;
  $("#race-review-link").hidden = !review;
  if (!review) return;
  $("#race-review-target").textContent = review.target;
  $("#race-review-decoded").textContent = review.decoded || "Aucun caractère décodé";
  const difference = review.difference;
  const practice = $("#race-review-practice");
  const letters = [...new Set([difference?.expected, difference?.received].filter((letter) => /^[A-Z]$/.test(letter ?? "")))];
  practice.hidden = !letters.length || !/^[A-Z]$/.test(difference?.expected ?? "");
  if (!practice.hidden) {
    const params = new URLSearchParams({ entrainer: letters.join(""), mode: currentRace()?.mode === "listen" ? "ecoute" : "emission" });
    practice.href = `index.html?${params}`;
    practice.textContent = `Travailler ${letters.join(" et ")} dans l’Atelier`;
  }
  let explanation = "Votre envoi correspond à la cible.";
  if (!review.decoded) {
    explanation = "Aucun caractère n’a été reçu pour cet essai.";
  } else if (difference) {
    const character = (value) => value === " " ? "une espace" : value ? `« ${value} »` : "la fin de l’envoi";
    explanation = `Premier écart au caractère ${difference.position + 1}. Attendu ${character(difference.expected)}, reçu ${character(difference.received)}.`;
    if (difference.timing) {
      const { expected, received, duration, threshold } = difference.timing;
      const mark = (value) => value === "." ? "point" : "trait";
      explanation += ` Le ${mark(expected)} attendu a été lu comme un ${mark(received)} (${duration} ms, seuil du trait à ${threshold} ms).`;
    } else if (difference.expectedMorse && difference.receivedMorse) {
      explanation += ` En Morse, ${difference.expectedMorse} était attendu et ${difference.receivedMorse} a été reçu.`;
    }
  }
  $("#race-review-difference").textContent = explanation;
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
  const countdown = currentRace()?.phase === "countdown";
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
  const relay = currentRace()?.relay;
  const runner = relay && currentRace().players.find(({ id }) => id === relay.runnerId)?.callsign;
  dockLabel.textContent = show ? "PARTEZ !" : relay ? (state.stationId === relay.runnerId ? "À vous d’envoyer" : `Au tour de ${runner}`) : "À envoyer";
  document.body.toggleAttribute("data-go", show);
  if (show) state.startTimer = setTimeout(showStartBanner, 930);
}

function sendWpm() {
  if (socket.connected && state.stationId) socket.emit("station:settings", { wpm: Number(wpmInput.value) });
}

function renderProgress(decoded) {
  if (decoded) $("#race-decoded").textContent = decoded;
  else resetAttempt();
}

function stopListeningPlayback(listener) {
  clearTimeout(listener.timer);
  listener.bus?.disconnect();
  listener.bus = null;
}

function resetListening() {
  stopListeningPlayback(state.listener);
  state.listener = {};
  $("#race-listen-play").textContent = "Activer le son du duel";
  $("#race-listen-play").disabled = false;
  $("#race-listen-status").textContent = "";
  $("#race-answer-message").textContent = "";
  $("#race-answer").value = "";
  $("#race-answer-submit").disabled = true;
}

function playListeningSignal(listener) {
  if (!settings.sound || !listener.signal || listener.bus || state.audio?.state !== "running" || currentRace()?.phase !== "active") return;
  const context = state.audio;
  const bufferMs = settings.jitter;
  const start = context.currentTime + bufferMs / 1000;
  const { pulses, durationMs, wpm } = listener.signal;
  const bus = context.createGain();
  bus.connect(audioSettings.output(context));
  listener.bus = bus;
  for (const { at, duration } of pulses) {
    const voice = startKeyTone(context, settings, start + at / 1000, bus);
    stopKeyTone(voice, start + (at + duration) / 1000);
  }
  $("#race-listen-play").disabled = true;
  $("#race-listen-play").textContent = "Lecture en cours";
  $("#race-listen-status").textContent = `Signal à ${wpm} WPM`;
  listener.timer = setTimeout(() => {
    bus.disconnect();
    listener.bus = null;
    listener.heard = true;
    $("#race-listen-play").disabled = false;
    $("#race-listen-play").textContent = "Réécouter";
    $("#race-listen-status").textContent = "Tapez votre réponse.";
    $("#race-answer-submit").disabled = false;
  }, durationMs + bufferMs + 35);
}

$("#race-listen-play").addEventListener("click", async () => {
  if (!settings.sound) {
    $("#page-audio-settings").scrollIntoView({ block: "nearest" });
    $("#race-listen-status").textContent = "Réactivez le son pour écouter le signal.";
    return;
  }
  const listener = state.listener;
  try {
    state.audio ??= new AudioContext();
    if (state.audio.state !== "running") await state.audio.resume();
    if (listener !== state.listener) return;
    if (listener.signal) playListeningSignal(listener);
    else $("#race-listen-status").textContent = "Son activé. Le signal sera joué au départ.";
  } catch {
    if (listener === state.listener) $("#race-listen-status").textContent = "Le son n’a pas pu démarrer. Réessayez.";
  }
});

$("#race-answer-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.soloMode || !state.listener.heard || currentRace()?.phase !== "active") return;
  const answer = $("#race-answer").value.trim();
  if (answer) socket.emit("race:answer", { text: answer });
});

function showReview(review) {
  state.review = review;
  renderReview();
}

function switchCourse(solo) {
  if (solo === state.soloMode) return;
  gameKey.release();
  resetListening();
  if (solo && isPlayer()) socket.emit("race:leave");
  if (!solo) {
    soloRace.cancel();
    state.solo = null;
  }
  state.soloMode = solo;
  state.dismissedResult = false;
  state.review = null;
  document.body.toggleAttribute("data-solo", solo);
  $("#race-lobby").hidden = solo;
  mode.hidden = solo;
  $("#game-title").textContent = solo ? "Chrono solo" : "Manche";
  $("#play-online").setAttribute("aria-pressed", String(!solo));
  $("#play-solo").setAttribute("aria-pressed", String(solo));
  resetAttempt();
  showStartBanner();
  if (!solo) sendWpm();
  updateClock(currentRace()?.remainingMs);
  renderRace();
}

$("#play-online").addEventListener("click", () => switchCourse(false));
$("#play-solo").addEventListener("click", () => switchCourse(true));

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
  $("#connection-light").classList.remove("online");
  $("#connection-status").textContent = "Reconnexion…";
  if (state.soloMode) return;
  state.dismissedResult = false;
  state.review = null;
  gameKey.cancel();
  resetListening();
  showStartBanner();
  resetAttempt();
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
  if (state.soloMode) {
    renderChannels(status.channelId);
    return;
  }
  state.dismissedResult = false;
  state.review = null;
  gameKey.cancel();
  resetListening();
  showStartBanner();
  resetAttempt();
  $("#channel-code").value = "";
  updateClock(null);
  renderChannels(status.channelId);
  renderRace();
});
function updateMatchView(race, previous) {
  const previousPhase = previous?.phase;
  const wasPlayer = state.soloMode || previous?.players.some(({ id }) => id === state.stationId);
  const playing = state.soloMode || isPlayer();
  if (race.phase !== previousPhase && race.phase === "countdown") {
    resetAttempt();
    resetListening();
    state.review = null;
    if (!state.soloMode) selectFormat(race.mode ?? (race.series ? "series" : "single"));
    level.value = race.level;
  }
  if (Boolean(wasPlayer) !== playing) {
    resetAttempt();
    state.review = null;
  }
  if (!previousPhase && !state.soloMode && race.mode) selectFormat(race.mode);
  if (race.phase !== previousPhase) {
    state.dismissedResult = false;
    showStartBanner(race.phase === "active");
    if (race.phase === "finished" && race.mode === "listen") resetListening();
  }
  const canSend = playing && race.mode !== "listen" && (!race.relay || race.relay.runnerId === state.stationId);
  if (race.phase !== "active" || !canSend) gameKey.cancel();
  updateClock(race.remainingMs);
  renderRace();
  if (race.phase === "active" && (previousPhase !== "active" || race.relay?.index !== previous?.relay?.index) && canSend &&
    !document.activeElement?.matches("input:not([readonly]):enabled, textarea:enabled, select:enabled, [contenteditable=true]")) {
    keyButton.focus({ preventScroll: true });
  }
}
socket.on("race:state", (race) => {
  const previous = state.race;
  state.race = race;
  if (!state.soloMode) updateMatchView(race, previous);
});
socket.on("race:pulse", (pulse) => { if (!state.soloMode) personalTimeline.appendPulse(pulse); });
socket.on("race:listen", (signal) => {
  if (state.soloMode || state.race?.mode !== "listen" || state.race.phase !== "active" || !isPlayer()) return;
  state.listener.signal = signal;
  $("#race-listen-play").textContent = "Écouter le signal";
  playListeningSignal(state.listener);
});
socket.on("race:answer-result", ({ message }) => {
  if (!state.soloMode && state.race?.mode === "listen") $("#race-answer-message").textContent = message;
});
socket.on("race:review", (review) => {
  if (!state.soloMode && state.race?.phase === "finished" && isPlayer()) showReview(review);
});
socket.on("race:progress", ({ decoded, interrupted }) => {
  if (state.soloMode) return;
  renderProgress(decoded);
  if (interrupted) {
    gameKey.cancel();
    showError("Essai interrompu. Relâchez le KEY et recommencez.");
  }
});
socket.on("protocol:error", ({ code, message }) => {
  if (state.soloMode) return;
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
  if (state.soloMode) soloRace.start(level.value, Number(wpmInput.value));
  else if (socket.connected) socket.emit("race:start", { level: level.value, mode: selectedFormat() });
}
mode.addEventListener("change", renderRace);
level.addEventListener("change", renderRace);
$("#race-start").addEventListener("click", startRace);
$("#race-replay").addEventListener("click", startRace);
function dismissResult() {
  state.dismissedResult = true;
  document.body.removeAttribute("data-result-dock");
}
$("#race-result-close").addEventListener("click", dismissResult);
$("#race-review-link").addEventListener("click", () => {
  dismissResult();
  const review = $("#race-review");
  review.focus({ preventScroll: true });
  review.scrollIntoView({ block: "nearest" });
});
function resetRaceAttempt() {
  gameKey.release();
  if (state.soloMode) soloRace.reset();
  else if (socket.connected) socket.emit("race:reset");
  keyButton.focus({ preventScroll: true });
}
$("#race-reset").addEventListener("click", resetRaceAttempt);
$("#race-dock-reset").addEventListener("click", resetRaceAttempt);
wpmInput.addEventListener("input", () => {
  $("#wpm-value").textContent = wpmInput.value;
  localStorage.setItem("morse-race-wpm", wpmInput.value);
  if (!state.soloMode) sendWpm();
});
audioSettings.subscribe(() => {
  if (settings.sound) return;
  stopKeyTone(state.voice);
  state.voice = null;
  const listener = state.listener;
  if (!listener.bus) return;
  stopListeningPlayback(listener);
  $("#race-listen-play").disabled = false;
  $("#race-listen-play").textContent = listener.heard ? "Réécouter" : "Écouter le signal";
  $("#race-listen-status").textContent = "Son coupé.";
});
window.addEventListener("pagehide", (event) => {
  if (!event.persisted) {
    soloRace.cancel();
    resetListening();
  }
});
