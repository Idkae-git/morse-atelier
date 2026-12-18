const CALLSIGN = /^[A-Z0-9][A-Z0-9 /-]{1,15}$/;
const CHANNEL_NAME = /^[A-Za-zÀ-ÿ0-9][A-Za-zÀ-ÿ0-9 _-]{1,23}$/u;
const PRIVATE_CODE = /^[A-Za-z0-9_-]{4,32}$/;

export class ProtocolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const plainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const exactKeys = (payload, allowed) => {
  if (!plainObject(payload)) throw new ProtocolError("INVALID_PAYLOAD", "Le message doit etre un objet.");
  const extras = Object.keys(payload).filter((key) => !allowed.includes(key));
  if (extras.length) throw new ProtocolError("UNEXPECTED_PROPERTY", `Propriete interdite : ${extras[0]}`);
};

export function validateJoin(payload) {
  exactKeys(payload, ["callsign"]);
  const callsign = String(payload.callsign || "").trim().toUpperCase();
  if (!CALLSIGN.test(callsign)) throw new ProtocolError("INVALID_CALLSIGN", "Indicatif invalide (2 a 16 caracteres). ");
  return { callsign };
}

export function validateSettings(payload) {
  exactKeys(payload, ["wpm"]);
  const wpm = Number(payload.wpm);
  if (!Number.isInteger(wpm) || wpm < 5 || wpm > 40) throw new ProtocolError("INVALID_WPM", "Le WPM doit etre compris entre 5 et 40.");
  return { wpm };
}

export function validateChannelCreate(payload) {
  exactKeys(payload, ["name", "private", "code"]);
  const name = String(payload.name || "").trim();
  const isPrivate = payload.private === true;
  const code = String(payload.code || "");
  if (!CHANNEL_NAME.test(name)) throw new ProtocolError("INVALID_CHANNEL", "Nom de canal invalide.");
  if (typeof payload.private !== "boolean") throw new ProtocolError("INVALID_CHANNEL", "Le type de canal est invalide.");
  if (isPrivate && !PRIVATE_CODE.test(code)) throw new ProtocolError("INVALID_CODE", "Le code prive doit contenir 4 a 32 caracteres.");
  if (!isPrivate && code) throw new ProtocolError("INVALID_CODE", "Un canal public ne prend pas de code.");
  return { name, private: isPrivate, code };
}

export function validateChannelJoin(payload) {
  exactKeys(payload, ["channelId", "code", "invite"]);
  const channelId = String(payload.channelId || "");
  const code = String(payload.code || "");
  if (!/^[a-z0-9-]{1,48}$/.test(channelId)) throw new ProtocolError("INVALID_CHANNEL", "Identifiant de canal invalide.");
  if (code && !PRIVATE_CODE.test(code)) throw new ProtocolError("INVALID_CODE", "Code prive invalide.");
  const invite = payload.invite ?? "";
  if (typeof invite !== "string" || (invite && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(invite))) {
    throw new ProtocolError("INVALID_INVITE", "Lien d’invitation invalide.");
  }
  return { channelId, code, invite };
}

export function validateKeyState(payload) {
  // Exact keys are intentional: text, symbols, durations and sender/channel IDs are rejected.
  exactKeys(payload, ["state", "timestamp", "sequence", "sessionId"]);
  if (payload.state !== 0 && payload.state !== 1) throw new ProtocolError("INVALID_KEY_STATE", "Etat KEY invalide.");
  if (!Number.isFinite(payload.timestamp) || payload.timestamp < 0 || payload.timestamp > 1e12) throw new ProtocolError("INVALID_TIMESTAMP", "Horodatage invalide.");
  if (!Number.isSafeInteger(payload.sequence) || payload.sequence < 1) throw new ProtocolError("INVALID_SEQUENCE", "Sequence invalide.");
  if (typeof payload.sessionId !== "string" || !/^[a-f0-9-]{36}$/.test(payload.sessionId)) throw new ProtocolError("INVALID_SESSION", "Session KEY invalide.");
  return payload;
}
