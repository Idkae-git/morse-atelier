import { randomUUID } from "node:crypto";
import { ProtocolError } from "./protocol.js";

export function attachRadioCalls(io, stations) {
  const queues = new Map();
  const calls = new Map();
  const lastCall = new Map();

  function queueState(channelId) {
    return (queues.get(channelId) ?? []).map((id) => {
      const { callsign } = stations.get(id);
      return { id, callsign };
    });
  }

  function removeFromQueue(station) {
    const channelId = station.channelId;
    const previous = queues.get(channelId);
    if (!previous?.includes(station.id)) return;
    const remaining = previous.filter((id) => id !== station.id);
    if (remaining.length) queues.set(channelId, remaining);
    else queues.delete(channelId);
    io.to(channelId).emit("radio:queue", queueState(channelId));
  }

  function close(call, status, extra) {
    calls.delete(call.id);
    clearTimeout(call.timer);
    const result = { id: call.id, callsign: call.recipient.callsign, status };
    io.to(call.sender.socketId).emit("radio:call-result", { ...result, ...extra });
    io.to(call.recipient.socketId).emit("radio:call-closed", { id: call.id });
  }

  function leave(station) {
    removeFromQueue(station);
    for (const call of calls.values()) {
      if (call.sender === station || call.recipient === station) close(call, "gone");
    }
  }

  function attach(socket, station, guarded) {
    socket.on("radio:queue-set", guarded((wantTurn) => {
      if (!station.radio || !station.channelId || typeof wantTurn !== "boolean") return;
      if (!wantTurn) return removeFromQueue(station);
      const channelId = station.channelId;
      const queue = queues.get(channelId) ?? [];
      if (queue.includes(station.id)) return;
      queue.push(station.id);
      queues.set(channelId, queue);
      io.to(channelId).emit("radio:queue", queueState(channelId));
    }));

    socket.on("radio:call", guarded((id) => {
      const recipient = stations.get(id);
      if (!station.radio || !station.channelId || !recipient?.radio || recipient.channelId !== station.channelId || recipient === station) {
        throw new ProtocolError("RADIO_CALL", "Cette station n’est plus disponible dans le canal.");
      }
      if (Date.now() - (lastCall.get(station.id) ?? 0) < 5000 ||
        [...calls.values()].some((call) => call.sender === station || call.recipient === recipient)) {
        throw new ProtocolError("RADIO_CALL", "Un appel est déjà en cours. Réessayez dans quelques instants.");
      }
      lastCall.set(station.id, Date.now());
      const call = { id: randomUUID(), sender: station, recipient };
      call.timer = setTimeout(() => close(call, "expired"), 45000);
      call.timer.unref();
      calls.set(call.id, call);
      socket.emit("radio:call-result", { id: call.id, status: "pending", callsign: recipient.callsign });
      io.to(recipient.socketId).emit("radio:incoming", { id: call.id, callsign: station.callsign });
    }));

    socket.on("radio:respond", guarded(({ id, ready } = {}) => {
      const call = calls.get(id);
      if (call?.recipient !== station || typeof ready !== "boolean") return;
      close(call, ready ? "ready" : "declined");
    }));
    socket.on("disconnect", () => lastCall.delete(station.id));
  }

  return { attach, leave, removeFromQueue, sync: (socket, channelId) => socket.emit("radio:queue", queueState(channelId)) };
}
