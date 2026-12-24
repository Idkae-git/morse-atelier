import { createSignalPlayer } from "./live-signal-audio.js";

export function createSignalInspector(panel, getAudio, getSettings) {
  const player = createSignalPlayer(getAudio, getSettings);
  const title = panel.querySelector("h3");
  const actual = panel.querySelector("[data-measured]");
  const reference = panel.querySelector("[data-reference]");
  const status = panel.querySelector("[role=status]");
  let item;
  let selected;
  let referenceMs;

  function close() {
    player.stop();
    selected?.removeAttribute("data-inspected");
    selected = null;
    panel.hidden = true;
    status.textContent = "";
  }

  function inspect(value, element) {
    close();
    item = value;
    selected = element;
    selected.setAttribute("data-inspected", "");
    const wpm = value.wpm || 12;
    referenceMs = 1200 / wpm * value.units;
    const scale = Math.max(value.duration, referenceMs);
    title.textContent = `${value.label} · ${wpm} WPM`;
    actual.value = `${Math.round(value.duration)} ms`;
    reference.value = `${Math.round(referenceMs)} ms`;
    actual.parentElement.style.setProperty("--measure", `${value.duration / scale * 100}%`);
    reference.parentElement.style.setProperty("--measure", `${referenceMs / scale * 100}%`);
    panel.hidden = false;
  }

  async function listen(duration) {
    if (!getSettings().sound) {
      status.textContent = "Le son est coupé dans les réglages.";
      return;
    }
    const pulses = item.silence
      ? [{ at: 0, duration: 70 }, { at: 70 + duration, duration: 70 }]
      : [{ at: 0, duration }];
    status.textContent = item.silence ? "Le silence est encadré par deux sons." : "";
    if (!await player.play({ pulses, durationMs: pulses.at(-1).at + pulses.at(-1).duration }, .5)) {
      if (!panel.hidden) status.textContent = "Le son n’a pas pu démarrer.";
    }
  }

  panel.querySelector("[data-play-measured]").addEventListener("click", () => listen(item.duration));
  panel.querySelector("[data-play-reference]").addEventListener("click", () => listen(referenceMs));
  panel.querySelector("[data-close]").addEventListener("click", () => {
    selected?.focus({ preventScroll: true });
    close();
  });
  return { inspect, close };
}
