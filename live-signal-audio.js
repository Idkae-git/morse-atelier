import { startKeyTone, stopKeyTone } from "./live-key.js";

export function pulsePlan(pulses) {
  let at = 0;
  const plan = pulses.map(({ duration, gapBefore }) => {
    at += gapBefore?.duration ?? 0;
    const pulse = { at, duration };
    at += duration;
    return pulse;
  });
  return { pulses: plan, durationMs: at };
}

export function createSignalPlayer(getAudio, getSettings) {
  let stopPlayback = null;
  let generation = 0;
  function stop() {
    generation += 1;
    stopPlayback?.();
    stopPlayback = null;
  }
  async function play(plan, speed = 1, ended = () => {}) {
    stop();
    const current = generation;
    const context = getAudio();
    try {
      if (context.state !== "running") await context.resume();
    } catch {
      return false;
    }
    if (generation !== current) return false;
    const bus = context.createGain();
    bus.connect(window.morseAudio.output(context));
    const start = context.currentTime + 0.045;
    const settings = getSettings();
    for (const { at, duration } of plan.pulses) {
      const voice = startKeyTone(context, settings, start + at / (1000 * speed), bus);
      stopKeyTone(voice, start + (at + duration) / (1000 * speed));
    }
    const timer = setTimeout(() => { stop(); ended(); }, plan.durationMs / speed + 90);
    stopPlayback = () => { clearTimeout(timer); bus.disconnect(); };
    return true;
  }
  return { play, stop };
}
