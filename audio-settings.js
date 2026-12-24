(() => {
  const keys = { tone: "morse-live-tone", volume: "morse-live-volume", sound: "morse-live-sound" };
  const defaults = { tone: 600, volume: 35, sound: true };
  const settings = { ...defaults };
  const listeners = new Set();
  const outputs = new WeakMap();
  const page = document.querySelector(".site-nav")?.dataset.current;
  const pageKey = `morse-audio-page-${page}`;
  if (page !== "station") {
    defaults.jitter = 90;
    settings.jitter = 90;
  }

  function normalize(name, value) {
    if (name === "sound") return value !== false && value !== "false";
    if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return defaults[name];
    const numeric = Number(value);
    if (name === "tone") return Math.min(1000, Math.max(300, Math.round(numeric / 10) * 10));
    if (name === "jitter") return Math.min(250, Math.max(30, Math.round(numeric / 10) * 10));
    return Math.min(100, Math.max(0, Math.round(numeric)));
  }

  function notify() {
    for (const listener of listeners) listener(settings);
  }

  function refresh() {
    const next = {};
    try {
      let saved;
      try { saved = JSON.parse(localStorage.getItem(pageKey)); } catch { /* Restore saved defaults. */ }
      if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
        saved = Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, localStorage.getItem(key)]));
        if (saved.tone === null && page === "atelier") {
          try {
            const previous = JSON.parse(localStorage.getItem("morse-training-v1"));
            if (Number.isFinite(previous?.tone)) saved.tone = previous.tone;
          } catch { /* Use the default tone. */ }
        }
        localStorage.setItem(pageKey, JSON.stringify(saved));
      }
      for (const name of Object.keys(defaults)) next[name] = normalize(name, saved[name]);
    } catch { return; }
    if (Object.keys(defaults).every((name) => next[name] === settings[name])) return;
    Object.assign(settings, next);
    notify();
  }

  function set(name, value) {
    if (!Object.hasOwn(defaults, name)) return;
    const next = normalize(name, value);
    if (settings[name] === next) return;
    settings[name] = next;
    try { localStorage.setItem(pageKey, JSON.stringify(settings)); } catch { /* Keep the choice in this page. */ }
    notify();
  }

  function subscribe(listener) {
    listeners.add(listener);
    listener(settings);
  }

  function bindControls() {
    const inputs = [...document.querySelectorAll("input[data-audio-setting]")];
    const values = [...document.querySelectorAll("output[data-audio-value]")];
    function render() {
      for (const input of inputs) {
        const name = input.dataset.audioSetting;
        if (name === "sound") input.checked = settings.sound;
        else input.value = String(settings[name]);
      }
      for (const output of values) output.value = String(settings[output.dataset.audioValue]);
    }
    subscribe(render);
    window.addEventListener("pageshow", () => requestAnimationFrame(render));
    for (const input of inputs) {
      input.autocomplete = "off";
      const name = input.dataset.audioSetting;
      if (name === "sound") input.addEventListener("change", () => set(name, input.checked));
      else input.addEventListener("input", () => set(name, input.value));
    }
  }

  function bindAppearance() {
    const select = document.querySelector("#console-accent");
    if (!select) return;
    const palette = { amber: "#ffc166", blue: "#7dd3fc", violet: "#c4b5fd", mono: "#e5e7eb" };
    const key = `morse-console-accent-${page}`;
    const style = document.documentElement.style;
    function render() {
      const accent = palette[select.value];
      for (const property of ["--accent", "--console-accent"]) {
        if (accent) style.setProperty(property, accent);
        else style.removeProperty(property);
      }
    }
    function load() {
      let saved;
      try { saved = localStorage.getItem(key); } catch { /* Use the default color. */ }
      select.value = Object.hasOwn(palette, saved) ? saved : "default";
      render();
    }
    select.addEventListener("change", () => {
      render();
      try { localStorage.setItem(key, select.value); } catch { /* Keep the display choice for this page. */ }
    });
    window.addEventListener("pageshow", () => requestAnimationFrame(load));
    load();
  }

  function output(context) {
    if (outputs.has(context)) return outputs.get(context);
    const volume = context.createGain();
    volume.gain.value = settings.sound ? settings.volume / 100 : 0;
    volume.connect(context.destination);
    outputs.set(context, volume);
    listeners.add(() => {
      if (context.state === "closed") return;
      const at = context.currentTime;
      volume.gain.cancelScheduledValues(at);
      volume.gain.setTargetAtTime(settings.sound ? settings.volume / 100 : 0, at, .008);
    });
    return volume;
  }

  function startTone(context, tone = settings.tone, at = context.currentTime, destination = output(context)) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = tone;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(.35, at + .008);
    oscillator.connect(gain).connect(destination);
    oscillator.start(at);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    return { oscillator, gain, context, stopped: false };
  }

  function stopTone(voice, when) {
    if (!voice || voice.stopped) return;
    voice.stopped = true;
    const { oscillator, gain, context } = voice;
    const at = Math.max(when ?? context.currentTime, context.currentTime);
    gain.gain.cancelScheduledValues(at);
    gain.gain.setTargetAtTime(0, at, .006);
    oscillator.stop(at + .035);
  }

  refresh();
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === pageKey) refresh();
  });
  window.addEventListener("pageshow", refresh);
  window.morseAudio = { settings, set, subscribe, output, startTone, stopTone };
  bindControls();
  bindAppearance();
})();
