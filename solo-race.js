import { MorseEngine, unitForWpm } from "./morse-engine.js";
import { RACE_PROMPTS } from "./race-prompts.js";
import { reviewAttempt } from "./race-review.js";

const STORAGE_KEY = "morse-solo-records";
const COUNTDOWN_MS = 3000;
const ROUND_MS = 120000;

export function createSoloRace({ onState, onPulse, onProgress, onReview }) {
  let records = {};
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null");
    records = Object.fromEntries(Object.keys(RACE_PROMPTS).filter((level) =>
      Number.isFinite(saved?.[level]) && saved[level] > 0).map((level) => [level, saved[level]]));
  } catch {
    // The race can still run when browser storage is unavailable.
  }
  const recent = new Map();
  let round = null;
  let phaseTimer;
  let letterTimer;
  let engine;
  let down;
  let lastUp;

  function publish() {
    const { phase, level, target, result, deadline } = round;
    onState({
      mode: "solo", phase, level, target: phase === "countdown" ? null : target, result,
      players: [], remainingMs: deadline ? Math.max(0, deadline - performance.now()) : null
    });
  }

  function clearAttempt() {
    clearTimeout(letterTimer);
    engine = null;
    down = null;
    lastUp = null;
  }

  function cancel() {
    clearTimeout(phaseTimer);
    round = null;
    clearAttempt();
  }

  function finish(now, won) {
    clearTimeout(phaseTimer);
    const review = reviewAttempt(round.target, engine);
    clearAttempt();
    round.phase = "finished";
    round.deadline = null;
    round.result = { reason: "timeout" };
    if (won) {
      const elapsedMs = Math.max(1, Math.round(now - round.startedAt));
      const previous = records[round.level];
      const record = !previous || elapsedMs < previous;
      if (record) {
        records[round.level] = elapsedMs;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(records)); } catch {}
      }
      round.result = { reason: "solo_complete", elapsedMs, previous, record };
    }
    publish();
    onReview(review);
  }

  function start(level, wpm) {
    cancel();
    const prompts = RACE_PROMPTS[level].filter((prompt) => prompt !== recent.get(level));
    const target = prompts[Math.floor(Math.random() * prompts.length)];
    recent.set(level, target);
    round = { phase: "countdown", level, target, wpm, deadline: performance.now() + COUNTDOWN_MS };
    phaseTimer = setTimeout(() => {
      round.phase = "active";
      round.startedAt = performance.now();
      round.deadline = round.startedAt + ROUND_MS;
      phaseTimer = setTimeout(() => finish(performance.now(), false), ROUND_MS);
      publish();
    }, COUNTDOWN_MS);
    publish();
  }

  function key(pressed) {
    if (round?.phase !== "active") return;
    const now = performance.now();
    if (now >= round.deadline) {
      finish(now, false);
      return;
    }
    if (pressed) {
      engine ??= new MorseEngine({ wpm: round.wpm });
      clearTimeout(letterTimer);
      down = now;
      return;
    }
    if (down === null) return;
    const duration = Math.max(1, now - down);
    if (duration > 5000) {
      reset();
      return;
    }
    const gap = lastUp === null ? null : down - lastUp;
    const gapBefore = gap === null ? null : { duration: gap, kind: engine.addGap(gap) };
    const mark = engine.addPulse(duration);
    down = null;
    lastUp = now;
    onPulse({ mark, duration, gapBefore });
    letterTimer = setTimeout(() => {
      const { decoded } = engine.snapshot({ finalizeCharacter: true });
      onProgress(decoded);
      const finishedAt = performance.now();
      if (decoded === round.target) finish(finishedAt, finishedAt < round.deadline);
    }, 3 * unitForWpm(round.wpm) + 250);
  }

  function reset() {
    if (round?.phase !== "active") return;
    clearAttempt();
    onProgress("");
  }

  return { start, key, reset, cancel, best: (level) => records[level] };
}
