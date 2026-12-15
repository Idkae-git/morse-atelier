import { randomUUID } from "node:crypto";
import { MorseEngine, unitForWpm } from "./morse-engine.js";

export class TransmissionSession {
  constructor({ station, channelId, config, emitRoom, emitOthers, onEnd }) {
    this.id = randomUUID();
    this.station = station;
    this.channelId = channelId;
    this.wpm = station.wpm;
    this.config = config;
    this.emitRoom = emitRoom;
    this.emitOthers = emitOthers;
    this.onEnd = onEnd;
    this.engine = new MorseEngine({ wpm: this.wpm });
    this.downAt = null;
    this.downReceivedAt = null;
    this.lastUpAt = null;
    this.gapBefore = null;
    this.endTimer = null;
    this.letterTimer = null;
    this.maxPressTimer = null;
    this.maxTransmissionTimer = null;
    this.ended = false;
  }

  start() {
    this.emitRoom("transmission:start", this.publicInfo());
    this.maxTransmissionTimer = setTimeout(() => this.finish("max_duration"), this.config.maxTransmissionMs);
  }

  publicInfo() {
    return { transmissionId: this.id, stationId: this.station.id, callsign: this.station.callsign, channelId: this.channelId, wpm: this.wpm };
  }

  keyDown(clientTimestamp, receivedAt, sequence) {
    if (this.downAt !== null) throw Object.assign(new Error("Appui KEY deja actif."), { code: "KEY_ALREADY_DOWN" });
    const gap = this.lastUpAt === null ? null : clientTimestamp - this.lastUpAt;
    this.gapBefore = null;
    if (gap !== null) {
      if (gap < 0) throw Object.assign(new Error("Horodatage KEY obsolete."), { code: "INVALID_TIMESTAMP" });
      this.gapBefore = { duration: gap, kind: this.engine.addGap(gap) };
    }
    this.clearFinalizeTimers();
    this.downAt = clientTimestamp;
    this.downReceivedAt = receivedAt;
    this.scheduleMaxPress();
    this.emitOthers("signal:state", { ...this.publicInfo(), state: 1, timestamp: clientTimestamp, sequence });
  }

  keyUp(clientTimestamp, receivedAt, sequence) {
    if (this.downAt === null) throw Object.assign(new Error("Relachement KEY sans appui."), { code: "KEY_ALREADY_UP" });
    const clientDuration = clientTimestamp - this.downAt;
    const receiveDuration = receivedAt - this.downReceivedAt;
    if (clientDuration <= 0 || clientDuration > this.config.maxPressMs || receiveDuration > this.config.maxPressMs + this.config.networkToleranceMs) {
      throw Object.assign(new Error("Duree d'appui invalide."), { code: "INVALID_DURATION" });
    }
    if (Math.abs(clientDuration - receiveDuration) > this.config.timestampDriftMs + Math.max(100, receiveDuration * 0.5)) {
      throw Object.assign(new Error("Horodatage incoherent avec la reception serveur."), { code: "TIMESTAMP_DRIFT" });
    }
    const mark = this.engine.addPulse(clientDuration);
    this.downAt = null;
    this.downReceivedAt = null;
    this.lastUpAt = clientTimestamp;
    clearTimeout(this.maxPressTimer);
    this.emitOthers("signal:state", { ...this.publicInfo(), state: 0, timestamp: clientTimestamp, sequence });
    this.emitRoom("signal:pulse", {
      ...this.publicInfo(), duration: clientDuration, mark, sequence, gapBefore: this.gapBefore
    });
    if (this.engine.pulses.length >= this.config.maxPulses) {
      this.finish("max_size");
      return { mark, duration: clientDuration };
    }
    this.scheduleFinalization();
    return { mark, duration: clientDuration };
  }

  scheduleMaxPress() {
    clearTimeout(this.maxPressTimer);
    this.maxPressTimer = setTimeout(() => this.finish("max_press"), this.config.maxPressMs + 50);
  }

  scheduleFinalization() {
    const unit = unitForWpm(this.wpm);
    const grace = this.config.decodeGraceMs;
    this.letterTimer = setTimeout(() => {
      const character = this.engine.finalizeCharacter();
      if (character) this.emitDecoded(character);
    }, unit * 3 + grace);
    const idle = Math.max(this.config.idleMs, unit * 8 + grace);
    this.endTimer = setTimeout(() => this.finish("idle"), idle);
  }

  emitDecoded(character = null) {
    const snapshot = this.engine.snapshot();
    this.emitRoom("signal:decoded", { ...this.publicInfo(), ...snapshot, character });
  }

  clearFinalizeTimers() {
    clearTimeout(this.letterTimer);
    clearTimeout(this.endTimer);
  }

  finish(reason = "idle") {
    if (this.ended) return;
    this.ended = true;
    this.clearFinalizeTimers();
    clearTimeout(this.maxPressTimer);
    clearTimeout(this.maxTransmissionTimer);
    if (this.downAt !== null) this.emitOthers("signal:state", { ...this.publicInfo(), state: 0, timestamp: this.downAt, forced: true });
    this.engine.finalizeCharacter();
    const snapshot = this.engine.snapshot();
    if (snapshot.pulseCount) this.emitDecoded();
    this.emitRoom("transmission:end", { ...this.publicInfo(), ...snapshot, reason });
    this.onEnd(this);
  }
}
