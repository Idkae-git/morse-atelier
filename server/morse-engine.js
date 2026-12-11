import { MORSE_TO_CHARACTER } from "./morse-alphabet.js";

export const unitForWpm = (wpm) => 1200 / wpm;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Stateful decoder. It only accepts durations computed from KEY state changes. */
export class MorseEngine {
  constructor({ wpm, ditDahThreshold = 2, letterGapThreshold = 2.5, wordGapThreshold = 6 } = {}) {
    this.wpm = wpm;
    this.unit = unitForWpm(wpm);
    this.thresholds = { ditDahThreshold, letterGapThreshold, wordGapThreshold };
    this.marks = [];
    this.words = [[]];
    this.samples = [];
    this.pulses = [];
  }

  addGap(duration) {
    if (!Number.isFinite(duration) || duration < 0) throw new TypeError("Invalid gap duration");
    const units = duration / this.unit;
    if (units >= this.thresholds.wordGapThreshold) {
      this.finalizeCharacter();
      this.finalizeWord();
      this.samples.push({ actual: duration, expected: this.unit * 7, units: 7 });
      return "word";
    }
    if (units >= this.thresholds.letterGapThreshold) {
      this.finalizeCharacter();
      this.samples.push({ actual: duration, expected: this.unit * 3, units: 3 });
      return "letter";
    }
    if (this.pulses.length) this.samples.push({ actual: duration, expected: this.unit, units: 1 });
    return "signal";
  }

  addPulse(duration) {
    if (!Number.isFinite(duration) || duration <= 0) throw new TypeError("Invalid pulse duration");
    const mark = duration < this.unit * this.thresholds.ditDahThreshold ? "." : "-";
    const units = mark === "." ? 1 : 3;
    this.marks.push(mark);
    this.pulses.push({ mark, duration });
    this.samples.push({ actual: duration, expected: this.unit * units, units });
    return mark;
  }

  finalizeCharacter() {
    if (!this.marks.length) return null;
    const morse = this.marks.join("");
    const character = MORSE_TO_CHARACTER[morse] || "�";
    this.words.at(-1).push({ morse, character });
    this.marks = [];
    return { morse, character };
  }

  finalizeWord() {
    const word = this.words.at(-1);
    if (!word?.length) return false;
    this.words.push([]);
    return true;
  }

  snapshot({ finalizeCharacter = false } = {}) {
    if (finalizeCharacter) this.finalizeCharacter();
    const completeWords = this.words.filter((word) => word.length);
    const decoded = completeWords.map((word) => word.map((item) => item.character).join("")).join(" ");
    const morse = completeWords.map((word) => word.map((item) => item.morse).join(" ")).join(" / ");
    const precisionValues = this.samples.map(({ actual, expected }) => clamp(100 * (1 - Math.abs(actual - expected) / expected), 0, 100));
    const unitSamples = this.samples.map(({ actual, units }) => actual / units).filter((value) => Number.isFinite(value));
    // Marks and spaces are both meaningful. Averaging their normalized unit
    // durations avoids bias when an operator tends to shorten marks but lengthen gaps.
    const effectiveUnit = unitSamples.length >= 2
      ? unitSamples.reduce((total, value) => total + value, 0) / unitSamples.length
      : null;
    return {
      morse,
      decoded,
      pendingMorse: this.marks.join(""),
      precision: precisionValues.length ? Math.round(precisionValues.reduce((a, b) => a + b, 0) / precisionValues.length) : null,
      effectiveWpm: effectiveUnit ? Math.round((1200 / effectiveUnit) * 10) / 10 : null,
      pulseCount: this.pulses.length
    };
  }
}

/** Convenience helper used by deterministic tests and possible future imports. */
export function decodeTimedPulses(pulses, wpm) {
  const engine = new MorseEngine({ wpm });
  pulses.forEach((pulse, index) => {
    if (index) engine.addGap(pulse.gap);
    engine.addPulse(pulse.duration);
  });
  return engine.snapshot({ finalizeCharacter: true });
}
