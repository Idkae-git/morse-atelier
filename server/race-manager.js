import { randomInt } from "node:crypto";
import { performance } from "node:perf_hooks";
import { ProtocolError } from "./protocol.js";
import { RACE_PROMPTS } from "./race-prompts.js";
import { reviewAttempt } from "./race-review.js";
import { TransmissionSession } from "./transmission-session.js";

const emptyLobby = () => ({ phase: "waiting", players: [], remainingMs: null, target: null, result: null });
const inRound = (lobby) => lobby?.phase === "countdown" || lobby?.phase === "active";
const SERIES_GOAL = 3;
const SERIES_LEVELS = ["letter", "short", "phrase"];
const SERIES_PHRASES = RACE_PROMPTS.phrase.filter((phrase) => phrase.length <= 20);

export class RaceManager {
  constructor(io, config, pickPrompt = (prompts) => prompts[randomInt(prompts.length)]) {
    this.io = io;
    this.config = config;
    this.pickPrompt = pickPrompt;
    this.lobbies = new Map();
  }

  snapshot(lobby) {
    if (!lobby) return emptyLobby();
    return {
      phase: lobby.phase,
      players: [...lobby.players.values()].map(({ station, wins }) => ({
        id: station.id, callsign: station.callsign, wins: lobby.series ? (lobby.series.scores.get(station.id) ?? 0) : wins
      })),
      level: lobby.level,
      remainingMs: inRound(lobby) ? Math.max(0, Math.ceil(lobby.deadline - performance.now())) : null,
      target: lobby.phase === "countdown" ? null : lobby.target,
      result: lobby.result,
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
      !["single", "series"].includes(mode) || Object.keys(payload).some((key) => key !== "level" && key !== "mode")) {
      throw new ProtocolError("INVALID_RACE_LEVEL", "Choisissez un niveau de course.");
    }
    const channelId = station.channelId;
    const lobby = this.lobbies.get(channelId);
    if (!lobby?.players.has(station.id) || lobby.players.size < 2) {
      throw new ProtocolError("RACE_NEEDS_PLAYERS", "Il faut au moins deux joueurs pour démarrer.");
    }
    if (inRound(lobby)) throw new ProtocolError("RACE_IN_PROGRESS", "Une manche est déjà en cours.");
    if (lobby.series?.status === "playing" && mode !== "series") {
      throw new ProtocolError("RACE_IN_PROGRESS", "Terminez la série avant de changer de format.");
    }
    if (mode === "single") lobby.series = null;
    else if (lobby.series?.status === "playing") lobby.series.round += 1;
    else lobby.series = { round: 1, status: "playing", scores: new Map() };

    lobby.level = lobby.series ? SERIES_LEVELS[Math.min(lobby.series.round, SERIES_LEVELS.length) - 1] : level;
    const shortPhrase = lobby.series && lobby.level === "phrase";
    const promptGroup = shortPhrase ? "series-phrase" : lobby.level;
    lobby.target = this.nextPrompt(lobby, promptGroup, shortPhrase ? SERIES_PHRASES : RACE_PROMPTS[lobby.level]);
    lobby.result = null;
    lobby.phase = "countdown";
    lobby.deadline = performance.now() + this.config.raceCountdownMs;
    lobby.timer = setTimeout(() => {
      lobby.phase = "active";
      lobby.promptHistory.get(promptGroup).add(lobby.target);
      lobby.startedAt = performance.now();
      lobby.deadline = lobby.startedAt + this.config.raceRoundMs;
      lobby.timer = setTimeout(() => this.finish(channelId, lobby, { reason: "timeout" }), this.config.raceRoundMs);
      this.broadcast(channelId);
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
    if (lobby?.phase !== "active" || !player) return;
    this.endAttempt(player);
    this.io.to(station.socketId).emit("race:progress", { decoded: "" });
  }

  key(station, event, receivedAt) {
    const channelId = station.channelId;
    const lobby = this.lobbies.get(channelId);
    const player = lobby?.players.get(station.id);
    if (lobby?.phase !== "active" || !player || receivedAt >= lobby.deadline) return;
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
          if (data.decoded === lobby.target && now < lobby.deadline) {
            if (lobby.series) {
              const wins = (lobby.series.scores.get(station.id) ?? 0) + 1;
              lobby.series.scores.set(station.id, wins);
              if (wins === SERIES_GOAL) lobby.series.status = "won";
            } else player.wins += 1;
            this.finish(channelId, lobby, { reason: "winner", stationId: station.id, callsign: station.callsign, elapsedMs: Math.round(now - lobby.startedAt) });
          }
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

  finish(channelId, lobby, result) {
    if (!inRound(lobby)) return;
    const wasCountdown = lobby.phase === "countdown";
    clearTimeout(lobby.timer);
    lobby.phase = "finished";
    lobby.result = result;
    if (wasCountdown) lobby.target = null;
    this.broadcast(channelId);
    for (const player of lobby.players.values()) {
      if (lobby.target) {
        this.io.to(player.station.socketId).emit("race:review", reviewAttempt(lobby.target, player.attempt?.engine));
      }
      this.endAttempt(player);
    }
  }
}
