(() => {
  const keys = { tone: "morse-live-tone", volume: "morse-live-volume", sound: "morse-live-sound" };
  const defaults = { tone: 600, volume: 35, sound: true };
  const settings = { ...defaults };
  const listeners = new Set();
  const outputs = new WeakMap();

  function normalize(name, value) {
    if (name === "sound") return value !== false && value !== "false";
    if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return defaults[name];
    const numeric = Number(value);
    if (name === "tone") return Math.min(1000, Math.max(300, Math.round(numeric / 10) * 10));
    return Math.min(100, Math.max(0, Math.round(numeric)));
  }

  function notify() {
    for (const listener of listeners) listener(settings);
  }

  function refresh() {
    const next = {};
    try {
      for (const [name, key] of Object.entries(keys)) next[name] = localStorage.getItem(key);
      if (next.tone === null) {
        try {
          const saved = JSON.parse(localStorage.getItem("morse-training-v1"));
          if (Number.isFinite(saved?.tone)) {
            next.tone = normalize("tone", saved.tone);
            localStorage.setItem(keys.tone, String(next.tone));
          }
        } catch { /* The other audio preferences can still be read. */ }
      }
    } catch { return; }
    for (const name of Object.keys(keys)) next[name] = normalize(name, next[name]);
    if (Object.keys(keys).every((name) => next[name] === settings[name])) return;
    Object.assign(settings, next);
    notify();
  }

  function set(name, value) {
    if (!Object.hasOwn(keys, name)) return;
    const next = normalize(name, value);
    if (settings[name] === next) return;
    try { localStorage.setItem(keys[name], String(next)); } catch { /* Keep the choice in this page. */ }
    settings[name] = next;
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
    if (event.key === null || event.key === "morse-training-v1" || Object.values(keys).includes(event.key)) refresh();
  });
  window.addEventListener("pageshow", refresh);
  window.morseAudio = { settings, set, subscribe, output, startTone, stopTone };
  bindControls();
})();
