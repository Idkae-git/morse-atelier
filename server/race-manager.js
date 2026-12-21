import { randomInt } from "node:crypto";
import { performance } from "node:perf_hooks";
import { ProtocolError } from "./protocol.js";
import { RACE_PROMPTS } from "./race-prompts.js";
import { reviewAnswer, reviewAttempt } from "./race-review.js";
import { listeningSignal } from "./race-listening.js";
import { TransmissionSession } from "./transmission-session.js";

const emptyLobby = () => ({ phase: "waiting", players: [], remainingMs: null, target: null, result: null });
const inRound = (lobby) => lobby?.phase === "countdown" || lobby?.phase === "active";
const SERIES_GOAL = 3;
const SERIES_LEVELS = ["letter", "short", "phrase"];
const SERIES_PHRASES = RACE_PROMPTS.phrase.filter((phrase) => phrase.length <= 20);
const RACE_MODES = ["single", "series", "listen", "relay"];

export class RaceManager {
  constructor(io, config, pickPrompt = (prompts) => prompts[randomInt(prompts.length)]) {
    this.io = io;
    this.config = config;
    this.pickPrompt = pickPrompt;
    this.lobbies = new Map();
  }

  snapshot(lobby) {
    if (!lobby) return emptyLobby();
    let target = lobby.target;
    if (lobby.phase === "countdown" || (lobby.mode === "listen" && lobby.phase === "active")) target = null;
    if (lobby.mode === "relay" && lobby.phase === "active") target = lobby.relay.legs[lobby.relay.index].target;
    return {
      phase: lobby.phase,
      mode: lobby.mode,
      players: [...lobby.players.values()].map(({ station, wins }) => ({
        id: station.id, callsign: station.callsign, wins: lobby.series ? (lobby.series.scores.get(station.id) ?? 0) : wins
      })),
      level: lobby.level,
      remainingMs: inRound(lobby) ? Math.max(0, Math.ceil(lobby.deadline - performance.now())) : null,
      target,
      result: lobby.result,
      relay: lobby.mode === "relay" && inRound(lobby) ? { index: lobby.relay.index, runnerId: lobby.relay.legs[lobby.relay.index].stationId } : null,
      series: lobby.series ? { round: lobby.series.round, goal: SERIES_GOAL, status: lobby.series.status } : null
    };
  }

  broadcast(channelId) {
    this.io.to(channelId).emit("race:state", this.snapshot(this.lobbies.get(channelId)));
  }

  sync(socket, channelId) {
    socket.emit("race:state", this.snapshot(this.lobbies.get(channelId)));
  }

  isPlayer(station) {
    return this.lobbies.get(station.channelId)?.players.has(station.id) ?? false;
  }

  playerInRound(station) {
    return this.isPlayer(station) && inRound(this.lobbies.get(station.channelId));
  }

  join(station) {
    const channelId = station.channelId;
    if (!station.callsign || !channelId) throw new ProtocolError("NOT_JOINED", "Rejoignez un canal pour jouer.");
    let lobby = this.lobbies.get(channelId);
    if (lobby?.players.has(station.id)) return;
    if (inRound(lobby)) throw new ProtocolError("RACE_IN_PROGRESS", "Attendez la fin de la manche pour rejoindre la course.");
    if (lobby?.series?.status === "playing") throw new ProtocolError("RACE_IN_PROGRESS", "Attendez la fin de la série pour rejoindre la course.");
    if (!lobby) {
      lobby = { phase: "waiting", players: new Map(), promptHistory: new Map(), target: null, result: null };
      this.lobbies.set(channelId, lobby);
    }
    if (lobby.players.size >= 12) throw new ProtocolError("RACE_FULL", "La course est complète.");
    lobby.players.set(station.id, { station, wins: 0, attempt: null });
    this.broadcast(channelId);
  }

  leave(station) {
    const channelId = station.channelId;
    const lobby = this.lobbies.get(channelId);
    const player = lobby?.players.get(station.id);
    if (!player) return;
    this.endAttempt(player);
    lobby.players.delete(station.id);
    if (lobby.series?.status === "playing") {
      lobby.series.scores.delete(station.id);
      if (lobby.players.size < 2) lobby.series.status = "abandoned";
    }
    if (!lobby.players.size) {
      clearTimeout(lobby.timer);
      this.lobbies.delete(channelId);
    } else if (inRound(lobby) && lobby.players.size < 2) {
      this.finish(channelId, lobby, { reason: "players_left" });
      return;
    }
    this.broadcast(channelId);
  }

  start(station, payload) {
    const { level, mode = "single" } = payload ?? {};
    if (typeof level !== "string" || !Object.hasOwn(RACE_PROMPTS, level) ||
      !RACE_MODES.includes(mode) || Object.keys(payload).some((key) => key !== "level" && key !== "mode")) {
      throw new ProtocolError("INVALID_RACE_LEVEL", "Choisissez un niveau de course.");
    }
    const channelId = station.channelId;
    const lobby = this.lobbies.get(channelId);
    if (!lobby?.players.has(station.id) || lobby.players.size < 2) {
      throw new ProtocolError("RACE_NEEDS_PLAYERS", "Il faut au moins deux joueurs pour démarrer.");
    }
    if (inRound(lobby)) throw new ProtocolError("RACE_IN_PROGRESS", "Une manche est déjà en cours.");
    if (mode === "relay" && lobby.players.size !== 2) {
      throw new ProtocolError("RACE_RELAY_PLAYERS", "Le relais se court à deux.");
    }
    if (lobby.series?.status === "playing" && mode !== "series") {
      throw new ProtocolError("RACE_IN_PROGRESS", "Terminez la série avant de changer de format.");
    }
    lobby.mode = mode;
    if (mode !== "series") lobby.series = null;
    else if (lobby.series?.status === "playing") lobby.series.round += 1;
    else lobby.series = { round: 1, status: "playing", scores: new Map() };

    lobby.level = mode === "relay" ? "phrase" : lobby.series ? SERIES_LEVELS[Math.min(lobby.series.round, SERIES_LEVELS.length) - 1] : level;
    const shortPhrase = (lobby.series || mode === "relay") && lobby.level === "phrase";
    const promptGroup = shortPhrase ? "short-phrase" : lobby.level;
    lobby.target = this.nextPrompt(lobby, promptGroup, shortPhrase ? SERIES_PHRASES : RACE_PROMPTS[lobby.level]);
    lobby.relay = null;
    if (mode === "relay") {
      const words = lobby.target.split(" ");
      const middle = Math.ceil(words.length / 2);
      const parts = [words.slice(0, middle).join(" "), words.slice(middle).join(" ")];
      lobby.relay = {
        index: 0,
        legs: [...lobby.players.keys()].map((stationId, index) => ({ stationId, target: parts[index] }))
      };
    }
    for (const player of lobby.players.values()) {
      player.review = null;
      player.answer = "";
      player.lastAnswerAt = -Infinity;
    }
    lobby.result = null;
    lobby.phase = "countdown";
    lobby.deadline = performance.now() + this.config.raceCountdownMs;
    lobby.timer = setTimeout(() => {
      lobby.phase = "active";
      lobby.promptHistory.get(promptGroup).add(lobby.target);
      lobby.startedAt = performance.now();
      lobby.deadline = lobby.startedAt + this.config.raceRoundMs;
      lobby.timer = setTimeout(() => this.finish(channelId, lobby, { reason: "timeout" }), this.config.raceRoundMs);
      const signal = mode === "listen" ? listeningSignal(lobby.target) : null;
      if (signal) lobby.answerAt = lobby.startedAt + signal.durationMs;
      this.broadcast(channelId);
      if (signal) {
        for (const { station } of lobby.players.values()) this.io.to(station.socketId).emit("race:listen", signal);
      }
    }, this.config.raceCountdownMs);
    this.broadcast(channelId);
  }

  nextPrompt(lobby, group, prompts) {
    if (!lobby.promptHistory.has(group)) lobby.promptHistory.set(group, new Set());
    const used = lobby.promptHistory.get(group);
    if (used.size === prompts.length) {
      const last = [...used].at(-1);
      used.clear();
      used.add(last);
    }
    return this.pickPrompt(prompts.filter((prompt) => !used.has(prompt)));
  }

  endAttempt(player) {
    const previous = player.attempt;
    player.attempt = null;
    previous?.finish("race_reset");
  }

  reset(station) {
    const lobby = this.lobbies.get(station.channelId);
    const player = lobby?.players.get(station.id);
    if (lobby?.phase !== "active" || !player || lobby.mode === "listen" ||
      (lobby.relay && lobby.relay.legs[lobby.relay.index].stationId !== station.id)) return;
    this.endAttempt(player);
    this.io.to(station.socketId).emit("race:progress", { decoded: "" });
  }

  key(station, event, receivedAt) {
    const channelId = station.channelId;
    const lobby = this.lobbies.get(channelId);
    const player = lobby?.players.get(station.id);
    if (lobby?.phase !== "active" || !player || receivedAt >= lobby.deadline) return;
    const leg = lobby.relay?.legs[lobby.relay.index];
    if (lobby.mode === "listen" || (leg && leg.stationId !== station.id)) return;
    if (!player.attempt) {
      if (event.state === 0) return;
      player.attempt = new TransmissionSession({
        station, channelId,
        config: { ...this.config, idleMs: this.config.raceRoundMs, maxTransmissionMs: this.config.raceRoundMs },
        emitOthers: () => {},
        emitRoom: (name, data) => {
          if (player.attempt?.id !== data.transmissionId || lobby.phase !== "active") return;
          if (name === "signal:pulse") {
            const { mark, duration, gapBefore } = data;
            this.io.to(station.socketId).emit("race:pulse", { mark, duration, gapBefore });
            return;
          }
          if (name !== "signal:decoded" || !data.character) return;
          this.io.to(station.socketId).emit("race:progress", { decoded: data.decoded });
          const now = performance.now();
          if (data.decoded !== (leg?.target ?? lobby.target) || now >= lobby.deadline) return;
          if (leg) {
            player.review = reviewAttempt(leg.target, player.attempt.engine);
            if (lobby.relay.index === 0) {
              this.endAttempt(player);
              lobby.relay.index += 1;
              this.broadcast(channelId);
            } else {
              const callsign = lobby.relay.legs.map(({ stationId }) => lobby.players.get(stationId).station.callsign).join(" · ");
              this.finish(channelId, lobby, { reason: "relay_complete", callsign, elapsedMs: Math.round(now - lobby.startedAt) });
            }
          } else this.win(lobby, player, now);
        },
        onEnd: (session) => {
          if (player.attempt !== session) return;
          player.attempt = null;
          this.io.to(station.socketId).emit("race:progress", { decoded: "", interrupted: true });
        }
      });
      player.attempt.start();
    }
    try {
      if (event.state === 1) player.attempt.keyDown(event.timestamp, receivedAt, event.sequence);
      else player.attempt.keyUp(event.timestamp, receivedAt, event.sequence);
    } catch (error) {
      this.reset(station);
      throw error;
    }
  }

  answer(station, payload) {
    if (!payload || typeof payload.text !== "string" || payload.text.length > 160 || Object.keys(payload).length !== 1) {
      throw new ProtocolError("INVALID_RACE_ANSWER", "Saisissez une réponse de 160 caractères au plus.");
    }
    const lobby = this.lobbies.get(station.channelId);
    const player = lobby?.players.get(station.id);
    const now = performance.now();
    if (lobby?.phase !== "active" || lobby.mode !== "listen" || !player || now >= lobby.deadline) return;
    if (now < lobby.answerAt) {
      this.io.to(station.socketId).emit("race:answer-result", { message: "Attendez la fin du signal." });
      return;
    }
    if (now - player.lastAnswerAt < 250) return;
    const answer = payload.text.normalize("NFD").replace(/\p{M}/gu, "").trim().replace(/\s+/g, " ").toUpperCase();
    if (!answer || answer.length > 160) return;
    player.lastAnswerAt = now;
    player.answer = answer;
    if (answer === lobby.target) this.win(lobby, player, now);
    else this.io.to(station.socketId).emit("race:answer-result", { message: "Réponse incorrecte. Vous pouvez réessayer." });
  }

  win(lobby, player, now) {
    const { station } = player;
    if (lobby.series) {
      const wins = (lobby.series.scores.get(station.id) ?? 0) + 1;
      lobby.series.scores.set(station.id, wins);
      if (wins === SERIES_GOAL) lobby.series.status = "won";
    } else player.wins += 1;
    this.finish(station.channelId, lobby, { reason: "winner", stationId: station.id, callsign: station.callsign, elapsedMs: Math.round(now - lobby.startedAt) });
  }

  finish(channelId, lobby, result) {
    if (!inRound(lobby)) return;
    const wasCountdown = lobby.phase === "countdown";
    clearTimeout(lobby.timer);
    lobby.phase = "finished";
    lobby.result = result;
    if (wasCountdown) lobby.target = null;
    this.broadcast(channelId);
    for (const [stationId, player] of lobby.players) {
      if (lobby.target) {
        const target = lobby.relay?.legs.find((leg) => leg.stationId === stationId)?.target ?? lobby.target;
        const review = player.review ?? (lobby.mode === "listen"
          ? reviewAnswer(target, player.answer)
          : reviewAttempt(target, player.attempt?.engine));
        this.io.to(player.station.socketId).emit("race:review", review);
      }
      this.endAttempt(player);
    }
  }
}
