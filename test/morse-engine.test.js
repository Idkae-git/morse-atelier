import test from "node:test";
import assert from "node:assert/strict";
import { decodeTimedPulses, MorseEngine, unitForWpm } from "../server/morse-engine.js";
import { MORSE } from "../server/morse-alphabet.js";

function timedText(text, wpm, variation = 0) {
  const unit = unitForWpm(wpm);
  const pulses = [];
  let index = 0;
  const vary = (value) => value * (1 + (index++ % 2 ? variation : -variation));
  for (const [wordIndex, word] of text.split(" ").entries()) {
    for (const [letterIndex, character] of [...word].entries()) {
      for (const [markIndex, mark] of [...MORSE[character]].entries()) {
        const gap = pulses.length ? (markIndex === 0 ? (letterIndex === 0 && wordIndex > 0 ? unit * 7 : unit * 3) : unit) : 0;
        pulses.push({ duration: vary(unit * (mark === "." ? 1 : 3)), gap: vary(gap) });
      }
    }
  }
  return pulses;
}

for (const wpm of [5, 12, 20, 30]) {
  test(`decode E T A S O and SOS at ${wpm} WPM`, () => {
    for (const text of ["E", "T", "A", "S", "O", "SOS"]) {
      assert.equal(decodeTimedPulses(timedText(text, wpm), wpm).decoded, text);
    }
  });
}

test("decodes digits, punctuation, letters and words", () => {
  const text = "CQ 123? /TEST=";
  const result = decodeTimedPulses(timedText(text, 12), 12);
  assert.equal(result.decoded, text);
  assert.match(result.morse, / \/ /);
});

test("accepts human timing variation and reports metrics", () => {
  const result = decodeTimedPulses(timedText("SOS 73", 20, 0.18), 20);
  assert.equal(result.decoded, "SOS 73");
  assert.ok(result.precision >= 75);
  assert.ok(result.effectiveWpm > 16 && result.effectiveWpm < 24);
});

test("unknown sequence is isolated as replacement character", () => {
  const engine = new MorseEngine({ wpm: 12 });
  for (let index = 0; index < 7; index += 1) {
    if (index) engine.addGap(100);
    engine.addPulse(100);
  }
  assert.equal(engine.snapshot({ finalizeCharacter: true }).decoded, "�");
});

test("rejects invalid durations", () => {
  const engine = new MorseEngine({ wpm: 12 });
  assert.throws(() => engine.addPulse(-1), /Invalid pulse/);
  assert.throws(() => engine.addGap(Number.NaN), /Invalid gap/);
});
