import { randomInt, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { ProtocolError, validateJoin } from "./protocol.js";
import { TransmissionSession } from "./transmission-session.js";
import { buildMissionRoute, MISSION_ROUTES } from "./mission-route.js";
import * as lastSignal from "./mission-expedition.js";
import * as campaign from "./mission-campaign.js";

const MAP_ROWS = ["A", "B", "C", "D", "E", "F"];
const ROOM_TTL = 30 * 60 * 1000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_LENGTH = 6;
const fail = (message) => { throw new ProtocolError("MISSION", message); };

export function createMissions(config, pickRoute = (routes) => routes[randomInt(routes.length)], pickExpeditionCase) {
  const rooms = new Map();
  const roomsByCode = new Map();
  const joined = new Map();

  function newCode() {
    let code;
    do {
      code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    } while (roomsByCode.has(code));
    return code;
  }

  function removeRoom(room) {
    clearTimeout(room.expiry);
    rooms.delete(room.id);
    roomsByCode.delete(room.code);
  }

  function phase(room) {
    if (room.finished) return "finished";
    if (room.players.length < 2) return "waiting";
    return room.since === null ? "paused" : "active";
  }

  function elapsed(room) {
    return Math.max(0, Math.round(room.elapsed + (room.since === null ? 0 : performance.now() - room.since)));
  }

  function operator(room) { return room.players[room.story ? room.story.expeditionOperator(room.expedition) : room.found.length % 2]; }
  function currentStage(room) { return room.plan.stages[room.found.length]; }
  function currentLeg(room) { return currentStage(room)?.legs[room.leg]; }
  function currentMessage(room) { return room.story ? room.story.expeditionMessage(room.expedition) : currentLeg(room)?.message; }

  function broadcast(room) {
    if (room.expedition) {
      for (const [index, player] of room.players.entries()) {
        const role = operator(room) === player ? "radio" : "navigation";
        player.socket?.emit("mission:state", {
          phase: phase(room), role, player: index, assisted: room.assisted, wpm: room.wpm,
          players: room.players.map(({ name, socket }) => ({ name, online: Boolean(socket) })),
          elapsedMs: elapsed(room), radioReady: room.radioReady, hint: room.expeditionHints[role] ?? "",
          errors: room.expedition.mistakes, adventure: room.story.expeditionView(room.expedition, role, room.assisted)
        });
      }
      return;
    }
    const stage = currentStage(room);
    const state = {
      phase: phase(room), assisted: room.assisted, wpm: room.wpm, total: room.route.length,
      players: room.players.map(({ name, socket }) => ({ name, online: Boolean(socket) })),
      found: room.found, wrong: [...room.wrong], radioReady: room.radioReady,
      hint: room.hint, elapsedMs: elapsed(room), penalty: room.penalty, errors: room.errors,
      trail: room.plan.notes.slice(0, room.found.length), passage: room.passage,
      stage: stage ? {
        title: stage.title, rule: stage.rule, leg: room.leg, legs: stage.legs.length
      } : null
    };
    for (const [index, player] of room.players.entries()) {
      const radio = operator(room) === player;
      player.socket?.emit("mission:state", {
        ...state, player: index, role: radio ? "radio" : "navigation",
        message: radio ? currentLeg(room)?.message ?? null : null
      });
    }
  }

  function endSignal(room, reason) {
    const transmission = room.transmission;
    room.transmission = null;
    transmission?.finish(reason);
  }

  function stopClock(room) {
    room.elapsed = elapsed(room);
    room.since = null;
  }

  function beginClock(room) {
    if (!room.finished && room.since === null && room.players.length === 2 && room.players.every(({ socket }) => socket)) {
      room.since = performance.now();
    }
  }

  function cleanup(room) {
    clearTimeout(room.expiry);
    if (room.players.length < 2 || room.players.some(({ socket }) => !socket)) {
      room.expiry = setTimeout(() => {
        endSignal(room, "mission_timeout");
        removeRoom(room);
        for (const player of room.players) {
          if (!player.socket) continue;
          player.socket.emit("mission:closed", "La mission a expiré. Vous pouvez en créer une autre.");
          joined.delete(player.socket.id);
        }
      }, ROOM_TTL);
      room.expiry.unref();
    }
  }

  function depart(socket, abandon = false) {
    const membership = joined.get(socket.id);
    if (!membership) return;
    const { room, player } = membership;
    joined.delete(socket.id);
    endSignal(room, "mission_disconnect");
    stopClock(room);
    player.socket = null;
    if (abandon) {
      removeRoom(room);
      endSignal(room, "mission_abandoned");
      for (const other of room.players) {
        if (!other.socket) continue;
        joined.delete(other.socket.id);
        other.socket.emit("mission:closed", "Votre partenaire a quitté la mission.");
      }
    } else {
      cleanup(room);
      if (!room.radioReady) {
        for (const other of room.players) other.socket?.emit("mission:clear");
      }
      broadcast(room);
    }
  }

  function resetLeg(room) {
    room.wrong = new Set();
    room.radioReady = false;
    room.hint = "";
    room.pulses = [];
  }

  function newRun(room, checkpoint) {
    if (room.story) {
      room.expedition = checkpoint ?? room.story.newExpedition(room.expedition, pickExpeditionCase);
      room.expeditionHints = {};
    } else {
      const available = MISSION_ROUTES.filter((route) => route.some((coordinate, index) => coordinate !== room.route?.[index]));
      room.route = [...pickRoute(available)];
      room.plan = buildMissionRoute(room.route);
      room.found = [];
      room.leg = 0;
      room.passage = null;
    }
    room.errors = 0;
    room.penalty = 0;
    room.elapsed = 0;
    room.since = null;
    room.finished = false;
    resetLeg(room);
    beginClock(room);
  }

  function attach(socket, station, guarded) {
    function connect(room, player) {
      player.socket = socket;
      joined.set(socket.id, { room, player });
      beginClock(room);
      cleanup(room);
      socket.emit("mission:joined", { id: room.id, seat: player.seat, code: room.code });
      broadcast(room);
      if (room.radioReady) {
        socket.emit("mission:recording", room.pulses);
        if (room.assisted || operator(room) === player) socket.emit("mission:decoded", currentMessage(room));
      }
    }
    function newPlayer(name, wpm) {
      const { callsign } = validateJoin({ callsign: name });
      return { station: { ...station, callsign, wpm }, name: callsign, seat: randomUUID(), socket: null };
    }
    socket.on("mission:create", guarded((payload) => {
      if (joined.has(socket.id)) return;
      if (rooms.size >= 256) fail("Toutes les cartes sont occupées. Réessayez dans quelques instants.");
      const assisted = payload?.assisted !== false;
      const preferredWpm = payload?.wpm;
      const wpm = Number.isInteger(preferredWpm) && preferredWpm >= 5 && preferredWpm <= 30
        ? preferredWpm : assisted ? 10 : 12;
      const player = newPlayer(payload?.name, wpm);
      const story = payload?.scenario === "island-voices" ? campaign : payload?.scenario === "last-signal" ? lastSignal : null;
      const room = { id: randomUUID(), code: newCode(), players: [player], assisted, wpm, story };
      newRun(room);
      rooms.set(room.id, room);
      roomsByCode.set(room.code, room);
      connect(room, player);
    }));
    socket.on("mission:join", guarded((payload) => {
      if (joined.has(socket.id)) return;
      const { id, code, seat, name, reconnect } = payload ?? {};
      let room;
      if (typeof code === "string") {
        const normalized = code.toUpperCase().replace(/[\s-]/g, "");
        if (normalized.length !== CODE_LENGTH || [...normalized].some((character) => !CODE_ALPHABET.includes(character))) {
          fail("Saisissez les six caractères du code de l’expédition.");
        }
        room = roomsByCode.get(normalized);
        if (!room) fail("Aucune expédition ouverte avec ce code. Vérifiez-le auprès de votre partenaire.");
      } else {
        room = typeof id === "string" && UUID.test(id) ? rooms.get(id) : null;
        if (!room) fail("Ce lien ne correspond plus à une mission ouverte.");
      }
      const returning = room.players.find((player) => player.seat === seat);
      if (returning) {
        if (returning.socket) {
          if (reconnect !== true || id !== room.id) fail("Cette place est ouverte dans une autre fenêtre.");
          const previous = returning.socket;
          depart(previous);
          previous.emit("mission:closed", "Votre place a été reprise dans une autre fenêtre.");
        }
        returning.station.id = station.id;
        connect(room, returning);
        return;
      }
      if (room.players.length >= 2) fail("Les deux places de cette mission sont déjà attribuées.");
      const player = newPlayer(name, room.wpm);
      room.players.push(player);
      connect(room, player);
    }));
    socket.on("mission:leave", () => depart(socket, true));
    socket.on("disconnect", () => depart(socket));
    socket.on("mission:restart", guarded((payload) => {
      const { room } = joined.get(socket.id) ?? {};
      if (!room?.finished || !room.players.every(({ socket }) => socket)) return;
      let checkpoint;
      if (payload?.checkpoint) {
        if (room.story !== campaign || payload.run !== room.expedition.run) return;
        checkpoint = campaign.resumeExpedition(room.expedition, payload.checkpoint);
        if (!checkpoint) return;
      }
      newRun(room, checkpoint);
      broadcast(room);
    }));
    socket.on("mission:clear", guarded(() => {
      const { room, player } = joined.get(socket.id) ?? {};
      if (!room || phase(room) !== "active" || operator(room) !== player || room.radioReady || !currentMessage(room)) return;
      endSignal(room, "mission_clear");
      room.pulses = [];
      for (const member of room.players) member.socket?.emit("mission:clear");
    }));
    socket.on("mission:hint", guarded(() => {
      const { room, player } = joined.get(socket.id) ?? {};
      if (!room || phase(room) !== "active") return;
      if (room.expedition) {
        const role = operator(room) === player ? "radio" : "navigation";
        if (room.expeditionHints[role]) return;
        room.expeditionHints[role] = room.story.expeditionHint(room.expedition, role);
        broadcast(room);
        return;
      }
      if (operator(room) === player || room.hint) return;
      room.penalty += room.assisted ? 0 : 15;
      room.hint = `La case à valider se trouve sur la ligne ${currentLeg(room).target[0]}.`;
      broadcast(room);
    }));
    socket.on("mission:act", guarded((payload) => {
      const { room, player } = joined.get(socket.id) ?? {};
      if (!room?.expedition || phase(room) !== "active") return;
      const role = operator(room) === player ? "radio" : "navigation";
      const result = room.story.playExpedition(room.expedition, role, payload, room.radioReady);
      if (!result) return;
      if (result === "advance") {
        endSignal(room, "expedition_scene");
        resetLeg(room);
        room.expeditionHints = {};
        if (room.expedition.step === "rescued") {
          stopClock(room);
          room.finished = true;
        }
      }
      broadcast(room);
    }));
    socket.on("mission:guess", guarded((coordinate) => {
      const { room, player } = joined.get(socket.id) ?? {};
      if (!room || room.expedition || phase(room) !== "active" || operator(room) === player || !room.radioReady ||
        typeof coordinate !== "string" || coordinate.length !== 2 || !MAP_ROWS.includes(coordinate[0]) ||
        !/^[1-6]$/.test(coordinate[1]) || room.wrong.has(coordinate) || room.found.includes(coordinate) || coordinate === room.passage) return;
      const { legs } = currentStage(room);
      if (coordinate === currentLeg(room).target) {
        if (room.leg + 1 < legs.length) {
          room.passage = coordinate;
          room.leg += 1;
        } else {
          room.found.push(coordinate);
          room.leg = 0;
          if (room.found.length === room.route.length) {
            stopClock(room);
            room.finished = true;
          }
        }
        resetLeg(room);
      } else {
        const firstTry = room.wrong.size === 0;
        room.wrong.add(coordinate);
        room.errors += 1;
        if (!room.assisted) room.penalty += 10;
        else if (!firstTry) room.penalty += 5;
      }
      broadcast(room);
    }));
  }

  function key(socket, event, receivedAt) {
    const { room, player } = joined.get(socket.id) ?? {};
    if (!room || phase(room) !== "active" || operator(room) !== player || room.radioReady) return;
    const expected = currentMessage(room);
    if (!expected) return;
    const partner = room.players.find((member) => member !== player);
    if (!room.transmission) {
      if (event.state === 0) return;
      const attempt = new TransmissionSession({
        station: player.station, channelId: room.id,
        config: { ...config, idleMs: room.story === campaign ? 30000 : 20000,
          maxTransmissionMs: room.story === campaign ? 100000 : 65000, maxPulses: 120 },
        emitOthers: (name, data) => partner.socket?.emit(`mission:${name}`, data),
        emitRoom: (name, data) => {
          if (room.transmission !== attempt) return;
          if (name === "transmission:start") {
            room.pulses = [];
            for (const member of room.players) member.socket?.emit("mission:clear");
          }
          if (name === "signal:pulse") {
            room.pulses.push({ mark: data.mark, duration: data.duration, gapBefore: data.gapBefore });
            player.socket?.emit("mission:pulse", data);
            partner.socket?.emit("mission:pulse", data);
          }
          if (name !== "signal:decoded" || !data.character) return;
          const complete = data.decoded.replaceAll(" ", "") === expected.replaceAll(" ", "");
          const decoded = complete ? expected : data.decoded;
          player.socket?.emit("mission:decoded", decoded);
          if (room.assisted) partner.socket?.emit("mission:decoded", decoded);
          if (complete) {
            room.radioReady = true;
            endSignal(room, "mission_coordinate");
            broadcast(room);
          }
        },
        onEnd: (session) => {
          if (room.transmission === session) room.transmission = null;
        }
      });
      room.transmission = attempt;
      attempt.start();
    }
    try {
      if (event.state === 1) room.transmission.keyDown(event.timestamp, receivedAt, event.sequence);
      else room.transmission.keyUp(event.timestamp, receivedAt, event.sequence);
    } catch (error) {
      endSignal(room, "mission_incorrect");
      throw error;
    }
  }

  return { attach, key, has: (socket) => joined.has(socket.id) };
}
