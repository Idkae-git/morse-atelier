import { randomUUID, timingSafeEqual, createHash } from "node:crypto";
import { ProtocolError } from "./protocol.js";

const hashCode = (code) => createHash("sha256").update(code).digest();

export class ChannelManager {
  constructor() {
    this.channels = new Map();
    this.channels.set("general", {
      id: "general", name: "Canal general", private: false, codeHash: null,
      members: new Set(), ownerId: null, transmitterId: null, createdAt: Date.now()
    });
  }

  create({ name, private: isPrivate, code }, ownerId) {
    if ([...this.channels.values()].some((channel) => channel.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      throw new ProtocolError("CHANNEL_EXISTS", "Un canal porte deja ce nom.");
    }
    const id = `ch-${randomUUID().slice(0, 8)}`;
    const channel = {
      id, name, private: isPrivate,
      codeHash: isPrivate ? hashCode(code) : null,
      invite: isPrivate ? randomUUID() : null,
      members: new Set(), ownerId, transmitterId: null, createdAt: Date.now()
    };
    this.channels.set(id, channel);
    return channel;
  }

  get(id) { return this.channels.get(id); }

  authorize(channel, code = "", invite = "") {
    if (!channel) throw new ProtocolError("CHANNEL_NOT_FOUND", "Canal introuvable.");
    if (!channel.private) return;
    if (invite && timingSafeEqual(hashCode(invite), hashCode(channel.invite))) return;
    if (!timingSafeEqual(hashCode(code), channel.codeHash)) {
      throw new ProtocolError("ACCESS_DENIED", invite ? "Lien d’invitation invalide." : "Code prive incorrect.");
    }
  }

  join(channelId, stationId, code, invite) {
    const channel = this.get(channelId);
    this.authorize(channel, code, invite);
    channel.members.add(stationId);
    return channel;
  }

  leave(channelId, stationId) {
    const channel = this.get(channelId);
    if (!channel) return;
    channel.members.delete(stationId);
    if (channel.transmitterId === stationId) channel.transmitterId = null;
    if (channel.id !== "general" && channel.members.size === 0) this.channels.delete(channel.id);
  }

  acquire(channelId, stationId) {
    const channel = this.get(channelId);
    if (!channel || !channel.members.has(stationId)) throw new ProtocolError("NOT_IN_CHANNEL", "Rejoignez un canal avant d'emettre.");
    if (channel.transmitterId && channel.transmitterId !== stationId) return false;
    channel.transmitterId = stationId;
    return true;
  }

  release(channelId, stationId) {
    const channel = this.get(channelId);
    if (channel?.transmitterId === stationId) channel.transmitterId = null;
  }

  list() {
    return [...this.channels.values()].map(({ id, name, private: isPrivate, members, transmitterId }) => ({
      id, name, private: isPrivate, stationCount: members.size, busy: Boolean(transmitterId)
    }));
  }
}
