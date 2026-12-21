import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { decodeRecording } from "./morse-recording.js";
import { ProtocolError } from "./protocol.js";

const BOX = /^[0-9a-f]{32}$/;
const SECRET = /^[0-9a-f]{64}$/;
const MESSAGE_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const TTL = 7 * 86400000;
const MAX_BOXES = 300;
const MAX_MESSAGES = 20;
const addressOf = (secret) => createHash("sha256").update(secret).digest("hex").slice(0, 32);
const error = (message) => { throw new ProtocolError("MAILBOX", message); };

export function createMailbox(io, filename) {
  let boxes = new Map();
  const readers = new Map();
  if (filename) {
    try { boxes = new Map(JSON.parse(readFileSync(filename, "utf8"))); }
    catch (failure) { if (failure.code !== "ENOENT") throw failure; }
  }

  function messages(address, now = Date.now()) {
    return (boxes.get(address) ?? []).filter(({ sentAt }) => now - sentAt <= TTL);
  }

  function commit(address, records) {
    const now = Date.now();
    const next = new Map();
    for (const key of boxes.keys()) {
      const current = messages(key, now);
      if (current.length && key !== address) next.set(key, current);
    }
    if (records.length) next.set(address, records);
    if (next.size > MAX_BOXES) error("La messagerie est pleine pour le moment.");
    if (filename) {
      try {
        mkdirSync(path.dirname(filename), { recursive: true });
        writeFileSync(`${filename}.tmp`, JSON.stringify([...next]), { mode: 0o600 });
        renameSync(`${filename}.tmp`, filename);
      } catch {
        error("Le stockage de la messagerie est temporairement indisponible.");
      }
    }
    boxes = next;
  }

  function update(address) {
    for (const [id, box] of readers) {
      if (box === address) io.to(id).emit("mail:messages", messages(address));
    }
  }

  function attach(socket, station, guarded) {
    let lastSent = 0;
    socket.on("mail:open", guarded((secret) => {
      if (secret == null) secret = randomBytes(32).toString("hex");
      if (typeof secret !== "string" || !SECRET.test(secret)) error("Cette boîte ne peut pas être ouverte.");
      const address = addressOf(secret);
      readers.set(socket.id, address);
      socket.emit("mail:address", { address, secret, persistent: Boolean(filename) });
      socket.emit("mail:messages", messages(address));
    }));

    socket.on("mail:send", guarded((payload) => {
      if (!station.callsign) error("Entrez votre indicatif dans la Station pour envoyer un message.");
      const { address, recording, requestId } = payload ?? {};
      if (typeof address !== "string" || !BOX.test(address)) error("L’adresse de boîte est invalide.");
      if (requestId !== undefined && (typeof requestId !== "string" || !MESSAGE_ID.test(requestId))) error("Cet envoi est invalide.");
      const now = Date.now();
      const previous = messages(address, now);
      if (requestId && previous.some(({ id, from }) => id === requestId && from === station.callsign)) {
        socket.emit("mail:sent", { id: requestId });
        return;
      }
      if (now - lastSent < 1500) error("Attendez un instant avant le prochain message.");
      if (!decodeRecording(recording)) error("Le signal est vide ou trop long.");
      if (previous.length >= MAX_MESSAGES) error("La boîte de réception du correspondant est pleine.");
      const record = {
        id: previous.some(({ id }) => id === requestId) ? randomUUID() : (requestId ?? randomUUID()),
        from: station.callsign, sentAt: now,
        recording: { wpm: recording.wpm, timing: recording.timing }
      };
      commit(address, [record, ...previous]);
      lastSent = now;
      socket.emit("mail:sent", { id: record.id });
      update(address);
    }));

    socket.on("mail:delete", guarded((id) => {
      const address = readers.get(socket.id);
      if (!address || typeof id !== "string") return;
      const previous = messages(address);
      const kept = previous.filter((message) => message.id !== id);
      if (previous.length === kept.length) return;
      commit(address, kept);
      update(address);
    }));
    socket.on("disconnect", () => readers.delete(socket.id));
  }

  return { attach };
}
