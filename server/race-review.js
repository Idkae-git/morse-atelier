import { MORSE } from "./morse-alphabet.js";

export function reviewAttempt(target, engine) {
  const { decoded = "", morse = "" } = engine?.snapshot({ finalizeCharacter: true }) ?? {};
  return reviewAnswer(target, decoded, morse, engine);
}

export function reviewAnswer(target, decoded, morse = "", engine) {
  const index = [...target].findIndex((character, position) => character !== decoded[position]);
  const review = { target, decoded, morse, difference: null };
  if (target === decoded) return review;

  const position = index < 0 ? target.length : index;
  const expected = target[position] ?? "";
  const received = decoded[position] ?? "";
  const codes = morse.split(" ");
  const expectedMorse = MORSE[expected] ?? "";
  const receivedMorse = received && codes[position] !== "/" ? (codes[position] ?? "") : "";
  const difference = { position, expected, received, expectedMorse, receivedMorse };
  review.difference = difference;
  if (!engine || !expectedMorse || expectedMorse.length !== receivedMorse.length) return review;

  const differentMarks = [...expectedMorse].flatMap((mark, i) => mark === receivedMorse[i] ? [] : [i]);
  if (differentMarks.length === 1) {
    const [mark] = differentMarks;
    const offset = codes.slice(0, position).join("").replaceAll("/", "").length;
    difference.timing = {
      expected: expectedMorse[mark],
      received: receivedMorse[mark],
      duration: Math.round(engine.pulses[offset + mark].duration),
      threshold: Math.ceil(engine.unit * engine.thresholds.ditDahThreshold)
    };
  }
  return review;
}
