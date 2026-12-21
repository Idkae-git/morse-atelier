import { MORSE } from "./morse-alphabet.js";
import { unitForWpm } from "./morse-engine.js";

export function listeningSignal(target, wpm = 18) {
  const unit = unitForWpm(wpm);
  const pulses = [];
  let at = 0;
  for (const [wordIndex, word] of target.split(" ").entries()) {
    if (wordIndex) at += 7 * unit;
    for (const [letterIndex, character] of [...word].entries()) {
      if (letterIndex) at += 3 * unit;
      for (const [markIndex, mark] of [...MORSE[character]].entries()) {
        if (markIndex) at += unit;
        const duration = (mark === "." ? 1 : 3) * unit;
        pulses.push({ at, duration });
        at += duration;
      }
    }
  }
  return { pulses, durationMs: Math.ceil(at), wpm };
}
