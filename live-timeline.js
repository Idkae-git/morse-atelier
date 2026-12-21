const silenceLabels = {
  signal: "Silence dans la lettre",
  letter: "Espace entre lettres",
  word: "Espace entre mots"
};

function durationLabel(duration) {
  const label = document.createElement("span");
  label.className = "stage-duration";
  label.textContent = `${Math.round(duration)} ms`;
  return label;
}

export function createMorseTimeline(timeline, emptyText, inspect) {
  function selectable(element, description, item) {
    if (inspect) {
      element.type = "button";
      element.addEventListener("click", () => inspect(item, element));
      element.setAttribute("aria-label", `Examiner · ${description}`);
    } else {
      element.setAttribute("role", "img");
      element.setAttribute("aria-label", description);
    }
  }
  function reset() {
    const placeholder = document.createElement("span");
    placeholder.className = "muted";
    placeholder.textContent = emptyText;
    timeline.replaceChildren(placeholder);
  }

  function appendPulse({ gapBefore, mark, duration, wpm }, { follow = true } = {}) {
    if (timeline.querySelector(".muted")) timeline.replaceChildren();
    const step = document.createElement("span");
    step.className = "timeline-step";
    if (gapBefore && Object.hasOwn(silenceLabels, gapBefore.kind)) {
      const gap = document.createElement(inspect ? "button" : "span");
      const label = silenceLabels[gapBefore.kind];
      const description = `${label} · ${Math.round(gapBefore.duration)} ms`;
      gap.className = `silence ${gapBefore.kind}`;
      gap.title = description;
      selectable(gap, description, { label, silence: true, duration: gapBefore.duration, units: { signal: 1, letter: 3, word: 7 }[gapBefore.kind], wpm });
      const gapLabel = document.createElement("span");
      gapLabel.className = "silence-label";
      if (gapBefore.kind === "letter") gapLabel.textContent = "Lettre";
      if (gapBefore.kind === "word") gapLabel.textContent = "Mot";
      gapLabel.append(durationLabel(gapBefore.duration));
      gap.append(gapLabel);
      step.append(gap);
    }
    const dash = mark === "-";
    const pulse = document.createElement("span");
    const label = dash ? "Trait" : "Point";
    const description = `${label} · ${Math.round(duration)} ms`;
    pulse.className = dash ? "pulse dah" : "pulse";
    pulse.title = description;
    const segment = document.createElement(inspect ? "button" : "span");
    selectable(inspect ? segment : pulse, description, { label, duration, wpm, units: dash ? 3 : 1 });
    segment.className = "timeline-segment";
    const durationText = durationLabel(duration);
    durationText.setAttribute("aria-hidden", "true");
    segment.append(pulse, durationText);
    step.append(segment);
    timeline.append(step);
    while (timeline.children.length > 100) timeline.firstElementChild.remove();
    if (follow) timeline.scrollLeft = timeline.scrollWidth;
    return step;
  }

  return { reset, appendPulse };
}
