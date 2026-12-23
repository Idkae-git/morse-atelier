import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { ChannelManager } from "./channel-manager.js";
import { RaceManager } from "./race-manager.js";
import { attachRadioCalls } from "./radio-calls.js";
import { createMissions } from "./mission-manager.js";
import { createMailbox } from "./mailbox.js";
import {
  ProtocolError, validateChannelCreate, validateChannelJoin, validateJoin,
  validateKeyState, validateSettings
} from "./protocol.js";
import { TransmissionSession } from "./transmission-session.js";

const DEFAULT_CONFIG = Object.freeze({
  idleMs: 2000,
  maxPressMs: 5000,
  maxTransmissionMs: 120000,
  maxPulses: 1000,
  networkToleranceMs: 1500,
  timestampDriftMs: 750,
  decodeGraceMs: 250,
  maxEventsPerSecond: 60,
  raceCountdownMs: 3000,
  raceRoundMs: 120000
});

export function attachRealtime(io, overrides = {}) {
  const config = { ...DEFAULT_CONFIG, ...overrides };
  const channels = new ChannelManager();
  const stations = new Map();
  const activeTransmissions = new Map();
  const races = new RaceManager(io, config, overrides.pickRacePrompt);
  const radioCalls = attachRadioCalls(io, stations);
  const missions = createMissions(config, overrides.pickMissionRoute, overrides.pickExpeditionCase);
  const mailbox = createMailbox(io, config.mailboxFile);

  const publicStation = (station) => ({ id: station.id, callsign: station.callsign, wpm: station.wpm, ...(station.radio ? { radio: true } : {}) });
  const emitChannelList = () => io.emit("channel:list", channels.list());
  const stationsFor = (channelId) => {
    const channel = channels.get(channelId);
    if (!channel) return [];
    return [...channel.members].map((id) => stations.get(id)).filter(Boolean).map(publicStation);
  };
  const emitPresence = (channelId) => {
    if (!channelId || !channels.get(channelId)) return;
    io.to(channelId).emit("station:list", stationsFor(channelId));
    const channel = channels.get(channelId);
    const transmitter = channel.transmitterId ? stations.get(channel.transmitterId) : null;
    io.to(channelId).emit("channel:status", {
      channelId, busy: Boolean(transmitter), transmitter: transmitter ? publicStation(transmitter) : null
    });
    emitChannelList();
  };

  io.on("connection", (socket) => {
    const station = {
      id: randomUUID(), socketId: socket.id, callsign: null, wpm: 12, channelId: null,
      keySessionId: randomUUID(), lastSequence: 0, lastTimestamp: null, lastReceivedAt: null,
      rateWindowAt: Date.now(), rateCount: 0
    };
    stations.set(station.id, station);

    const fail = (error) => {
      const code = error?.code || "SERVER_ERROR";
      const message = error instanceof ProtocolError || error?.code ? error.message : "Erreur interne du protocole.";
      socket.emit("protocol:error", { code, message });
    };
    const guarded = (handler) => (payload) => {
      try { handler(payload); } catch (error) { fail(error); }
    };
    const currentTransmission = () => activeTransmissions.get(station.id);
    const finishTransmission = (reason) => currentTransmission()?.finish(reason);

    const leaveCurrentChannel = (reason = "channel_leave") => {
      if (!station.channelId) return;
      const previous = station.channelId;
      finishTransmission(reason);
      socket.leave(previous);
      radioCalls.leave(station);
      races.leave(station);
      channels.leave(previous, station.id);
      station.channelId = null;
      emitPresence(previous);
    };

    const joinChannel = (channelId, code = "", invite = "") => {
      const target = channels.get(channelId);
      channels.authorize(target, code, invite);
      if (station.channelId === channelId) return;
      leaveCurrentChannel();
      channels.join(channelId, station.id, code, invite);
      station.channelId = channelId;
      socket.join(channelId);
      socket.emit("channel:status", {
        channelId, busy: Boolean(target.transmitterId), transmitter: null, joined: true, invite: target.invite ?? null
      });
      emitPresence(channelId);
      races.sync(socket, channelId);
      radioCalls.sync(socket, channelId);
    };

    socket.emit("station:session", { stationId: station.id, sessionId: station.keySessionId, sequence: 0 });
    socket.emit("channel:list", channels.list());
    radioCalls.attach(socket, station, guarded);
    missions.attach(socket, station, guarded);
    mailbox.attach(socket, station, guarded);
    socket.on("radio:available", () => {
      if (station.radio) return;
      station.radio = true;
      emitPresence(station.channelId);
    });

    socket.on("station:join", guarded((payload) => {
      const { callsign } = validateJoin(payload);
      if (races.playerInRound(station)) throw new ProtocolError("RACE_IN_PROGRESS", "L’indicatif est verrouillé pendant une manche.");
      station.callsign = callsign;
      joinChannel("general");
      if (races.isPlayer(station)) races.broadcast(station.channelId);
      socket.emit("station:joined", { ...publicStation(station), sessionId: station.keySessionId, channelId: station.channelId });
    }));

    socket.on("station:leave", () => {
      leaveCurrentChannel("station_leave");
      station.callsign = null;
    });

    socket.on("station:settings", guarded((payload) => {
      if (currentTransmission() || races.playerInRound(station)) throw new ProtocolError("TRANSMISSION_ACTIVE", "Le WPM est verrouillé pendant une transmission ou une manche.");
      const { wpm } = validateSettings(payload);
      station.wpm = wpm;
      emitPresence(station.channelId);
    }));

    socket.on("station:ping", (ack) => { if (typeof ack === "function") ack(); });

    socket.on("channel:create", guarded((payload) => {
      if (!station.callsign) throw new ProtocolError("NOT_JOINED", "Enregistrez d'abord votre station.");
      const data = validateChannelCreate(payload);
      const channel = channels.create(data, station.id);
      emitChannelList();
      joinChannel(channel.id, data.code);
    }));

    socket.on("channel:join", guarded((payload) => {
      if (!station.callsign) throw new ProtocolError("NOT_JOINED", "Enregistrez d'abord votre station.");
      const { channelId, code, invite } = validateChannelJoin(payload);
      joinChannel(channelId, code, invite);
    }));

    socket.on("channel:leave", () => {
      if (station.channelId === "general") return;
      leaveCurrentChannel();
      if (station.callsign) joinChannel("general");
    });

    socket.on("race:join", guarded(() => {
      races.join(station);
      finishTransmission("race_join");
    }));
    socket.on("race:leave", guarded(() => races.leave(station)));
    socket.on("race:start", guarded((payload) => races.start(station, payload)));
    socket.on("race:answer", guarded((payload) => races.answer(station, payload)));
    socket.on("race:reset", guarded(() => races.reset(station)));

    const acceptKey = (payload, mission = false) => {
      if (mission ? !missions.has(socket) : !station.callsign || !station.channelId) {
        throw new ProtocolError("NOT_JOINED", "Station non enregistree.");
      }
      const event = validateKeyState(payload);
      if (event.sessionId !== station.keySessionId) throw new ProtocolError("STALE_SESSION", "Evenement d'une ancienne session refuse.");

      const nowDate = Date.now();
      if (nowDate - station.rateWindowAt >= 1000) {
        station.rateWindowAt = nowDate;
        station.rateCount = 0;
      }
      station.rateCount += 1;
      if (station.rateCount > config.maxEventsPerSecond) throw new ProtocolError("RATE_LIMIT", "Trop d'evenements KEY.");
      if (event.sequence !== station.lastSequence + 1) {
        finishTransmission("sequence_error");
        races.reset(station);
        throw new ProtocolError(event.sequence <= station.lastSequence ? "DUPLICATE_EVENT" : "SEQUENCE_GAP", "Sequence KEY incorrecte.");
      }

      const receivedAt = performance.now();
      if (station.lastTimestamp !== null) {
        const clientDelta = event.timestamp - station.lastTimestamp;
        const receiveDelta = receivedAt - station.lastReceivedAt;
        if (clientDelta <= 0 || clientDelta - receiveDelta > 5000) {
          finishTransmission("timestamp_error");
          races.reset(station);
          throw new ProtocolError("INVALID_TIMESTAMP", "Horodatage KEY non monotone ou incoherent.");
        }
      }
      station.lastSequence = event.sequence;
      station.lastTimestamp = event.timestamp;
      station.lastReceivedAt = receivedAt;

      return { event, receivedAt };
    };

    socket.on("race:key", guarded((payload) => {
      const { event, receivedAt } = acceptKey(payload);
      races.key(station, event, receivedAt);
    }));
    socket.on("mission:key", guarded((payload) => {
      const { event, receivedAt } = acceptKey(payload, true);
      missions.key(socket, event, receivedAt);
    }));

    socket.on("key:state", guarded((payload) => {
      const { event, receivedAt } = acceptKey(payload);
      if (races.isPlayer(station)) return;
      let transmission = currentTransmission();
      if (event.state === 1 && !transmission) {
        if (!channels.acquire(station.channelId, station.id)) throw new ProtocolError("CHANNEL_BUSY", "Le canal est occupe.");
        radioCalls.removeFromQueue(station);
        const roomId = station.channelId;
        transmission = new TransmissionSession({
          station, channelId: roomId, config,
          emitRoom: (name, data) => io.to(roomId).emit(name, data),
          emitOthers: (name, data) => socket.to(roomId).emit(name, data),
          onEnd: (session) => {
            if (activeTransmissions.get(station.id) !== session) return;
            activeTransmissions.delete(station.id);
            channels.release(roomId, station.id);
            emitPresence(roomId);
          }
        });
        activeTransmissions.set(station.id, transmission);
        transmission.start();
        emitPresence(station.channelId);
      }
      if (!transmission) throw new ProtocolError("KEY_ALREADY_UP", "Relachement KEY sans transmission.");
      if (event.state === 1) transmission.keyDown(event.timestamp, receivedAt, event.sequence);
      else transmission.keyUp(event.timestamp, receivedAt, event.sequence);
    }));

    socket.on("disconnect", () => {
      const previous = station.channelId;
      finishTransmission("disconnect");
      radioCalls.leave(station);
      races.leave(station);
      if (previous) channels.leave(previous, station.id);
      stations.delete(station.id);
      if (previous) emitPresence(previous);
      emitChannelList();
    });
  });

  return { channels, stations, activeTransmissions };
}
