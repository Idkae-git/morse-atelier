import test from "node:test";
import assert from "node:assert/strict";
import { MORSE } from "../server/morse-alphabet.js";
import { RACE_PROMPTS } from "../server/race-prompts.js";

test("race has varied, playable targets for each difficulty", () => {
  const bounds = { letter: [1, 1, 26], short: [2, 3, 100], medium: [4, 6, 200], long: [7, 10, 200] };
  for (const [level, [minLength, maxLength, minCount]] of Object.entries(bounds)) {
    const prompts = RACE_PROMPTS[level];
    assert.ok(prompts.length >= minCount);
    assert.ok(prompts.every((prompt) => /^[A-Z]+$/.test(prompt) && prompt.length >= minLength && prompt.length <= maxLength));
  }
  assert.ok(RACE_PROMPTS.phrase.length >= 30);
  assert.ok(RACE_PROMPTS.phrase.every((prompt) => /^[A-Z]+( [A-Z]+){2,5}$/.test(prompt)));
  for (const prompts of Object.values(RACE_PROMPTS)) {
    assert.equal(new Set(prompts).size, prompts.length);
    assert.ok(prompts.every((prompt) => [...prompt].every((letter) => letter === " " || Object.hasOwn(MORSE, letter))));
  }
});
