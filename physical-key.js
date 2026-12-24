(() => {
  const key = "morse-physical-key";
  const codes = { ControlLeft: ".", ControlRight: "-", BracketLeft: ".", BracketRight: "-" };
  let settings = { enabled: false, reversed: false };
  const resets = new Set();

  function load() {
    try {
      const current = JSON.parse(localStorage.getItem(key));
      return { enabled: current?.enabled === true, reversed: current?.reversed === true };
    } catch { return { enabled: false, reversed: false }; }
  }

  function markFor(code) {
    if (!Object.hasOwn(codes, code)) return null;
    const mark = codes[code];
    return settings.reversed ? (mark === "." ? "-" : ".") : mark;
  }

  function bind(button, { getWpm, prepare, onPress, onRelease }) {
    const held = new Map();
    const pending = new Set();
    let last = "-";
    let timer = null;
    let down = false;

    function stop(send = true) {
      clearTimeout(timer);
      timer = null;
      held.clear();
      pending.clear();
      last = "-";
      if (down) {
        down = false;
        onRelease(send);
      }
    }

    function next() {
      timer = null;
      if (button.disabled || !settings.enabled || document.activeElement !== button) { stop(); return; }
      const available = new Set([...held.values(), ...pending]);
      const alternate = last === "." ? "-" : ".";
      const mark = available.has(alternate) ? alternate : available.has(last) ? last : null;
      if (!mark) { last = "-"; return; }
      pending.delete(mark);
      const wpm = Math.min(40, Math.max(5, Number(getWpm()) || 12));
      const unit = 1200 / wpm;
      try { prepare?.(); } catch { /* Let the page handle unavailable audio. */ }
      const end = performance.now() + unit * (mark === "." ? 1 : 3);
      if (!onPress()) { stop(); return; }
      down = true;
      last = mark;
      timer = setTimeout(() => {
        down = false;
        onRelease(true);
        timer = setTimeout(next, unit);
      }, Math.max(0, end - performance.now()));
    }

    button.addEventListener("keydown", (event) => {
      const mark = markFor(event.code);
      if (!settings.enabled || !mark || button.disabled || event.altKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (event.repeat || held.has(event.code)) return;
      held.set(event.code, mark);
      pending.add(mark);
      if (timer === null) next();
    });
    button.addEventListener("keyup", (event) => {
      if (held.delete(event.code)) event.preventDefault();
    });
    button.addEventListener("blur", () => stop());
    window.addEventListener("blur", () => stop());
    window.addEventListener("pagehide", () => stop());
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
    resets.add(stop);
    return { stop };
  }

  const panel = document.querySelector("#station-settings, #page-audio-settings");
  if (panel) {
    const details = document.createElement("details");
    details.className = "physical-key-settings";
    details.innerHTML = `<summary>Clé Morse USB</summary>
      <label class="check"><input type="checkbox" data-enable> Activer les deux palettes</label>
      <label class="check"><input type="checkbox" data-reverse> Inverser point et trait</label>
      <button class="physical-key-test" type="button">Tester les contacts</button>
      <p class="physical-key-status" role="status">Sélectionnez le test, puis pressez chaque palette.</p>
      <p class="physical-key-status">Une fois activée, la clé fonctionne quand le bouton KEY a le focus. Utilisez Tab pour l’atteindre.</p>`;
    panel.append(details);
    const enabled = details.querySelector("[data-enable]");
    const reversed = details.querySelector("[data-reverse]");
    const probe = details.querySelector("button");
    const status = details.querySelector("[role=status]");
    const seen = new Set();

    function sync() {
      const next = load();
      if (settings.enabled !== next.enabled || settings.reversed !== next.reversed) resets.forEach((stop) => stop());
      settings = next;
      enabled.checked = settings.enabled;
      reversed.checked = settings.reversed;
    }

    function save() {
      resets.forEach((stop) => stop());
      settings = { enabled: enabled.checked, reversed: reversed.checked };
      seen.clear();
      status.textContent = "Sélectionnez le test, puis pressez chaque palette.";
      try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* Keep the setting in this tab. */ }
    }

    enabled.addEventListener("change", save);
    reversed.addEventListener("change", save);
    probe.addEventListener("click", () => {
      seen.clear();
      probe.focus();
      status.textContent = "En attente des deux palettes…";
    });
    probe.addEventListener("keydown", (event) => {
      const mark = markFor(event.code);
      if (!mark || event.repeat) return;
      event.preventDefault();
      seen.add(mark);
      const name = mark === "." ? "Point détecté" : "Trait détecté";
      status.textContent = seen.size === 2 ? `Les deux contacts répondent · ${name}.` : `${name}. Essayez l’autre palette.`;
    });
    window.addEventListener("storage", (event) => { if (!event.key || event.key === key) sync(); });
    window.addEventListener("pageshow", () => requestAnimationFrame(sync));
    sync();
  }
  window.morsePhysicalKey = { bind };
})();
