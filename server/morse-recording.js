import { MorseEngine } from "./morse-engine.js";

export const MAX_RECORDING_PULSES = 120;
export const MAX_RECORDING_MS = 35000;

export function decodeRecording(recording) {
  const { wpm, timing } = recording ?? {};
  if (!Number.isInteger(wpm) || wpm < 5 || wpm > 40 || !Array.isArray(timing) || !timing.length ||
    timing.length > MAX_RECORDING_PULSES) return null;
  const engine = new MorseEngine({ wpm });
  const pulses = [];
  let total = 0;
  for (const [index, pair] of timing.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2) return null;
    const [gap, duration] = pair;
    if (!Number.isInteger(gap) || gap < 0 || (!index && gap !== 0) || !Number.isInteger(duration) || duration < 1 || duration > 5000) return null;
    total += gap + duration;
    if (total > MAX_RECORDING_MS) return null;
    const gapBefore = index ? { duration: gap, kind: engine.addGap(gap) } : null;
    const mark = engine.addPulse(duration);
    pulses.push({ mark, duration, gapBefore });
  }
  return { pulses, decoded: engine.snapshot({ finalizeCharacter: true }).decoded, wpm };
}
