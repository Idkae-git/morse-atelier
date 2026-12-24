(() => {
  const key = "morse-physical-key";
  const codes = { ControlLeft: ".", ControlRight: "-", BracketLeft: ".", BracketRight: "-" };
  let settings = { enabled: false, reversed: false, mouse: false };
  const resets = new Set();

  function load() {
    try {
      const current = JSON.parse(localStorage.getItem(key));
      return { enabled: current?.enabled === true, reversed: current?.reversed === true, mouse: current?.mouse === true };
    } catch { return { enabled: false, reversed: false, mouse: false }; }
  }

  function orient(mark) {
    return settings.reversed ? (mark === "." ? "-" : ".") : mark;
  }

  function markFor(code) {
    return Object.hasOwn(codes, code) ? orient(codes[code]) : null;
  }

  function bind(button, { getWpm, prepare, onPress, onRelease }) {
    const held = new Map();
    const pending = new Set();
    let last = "-";
    let timer = null;
    let down = false;
    let mousePointer = null;

    function stop(send = true) {
      clearTimeout(timer);
      timer = null;
      held.clear();
      pending.clear();
      mousePointer = null;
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

    function hold(input, mark) {
      if (held.has(input)) return;
      held.set(input, mark);
      pending.add(mark);
      if (timer === null) next();
    }

    function updateMouse(buttons) {
      for (const [mask, mark] of [[1, "."], [2, "-"]]) {
        const input = `mouse:${mask}`;
        if (buttons & mask) hold(input, orient(mark));
        else held.delete(input);
      }
    }

    button.addEventListener("keydown", (event) => {
      const mark = markFor(event.code);
      if (!settings.enabled || !mark || button.disabled || event.altKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      if (!event.repeat) hold(event.code, mark);
    });
    button.addEventListener("keyup", (event) => {
      if (held.delete(event.code)) event.preventDefault();
    });
    button.addEventListener("pointerdown", (event) => {
      if (!settings.enabled || !settings.mouse || button.disabled || event.pointerType !== "mouse" || !(event.buttons & 3)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      button.focus({ preventScroll: true });
      mousePointer = event.pointerId;
      button.setPointerCapture(event.pointerId);
      updateMouse(event.buttons);
    }, true);
    button.addEventListener("pointermove", (event) => {
      if (event.pointerId === mousePointer) updateMouse(event.buttons);
    });
    button.addEventListener("pointerup", (event) => {
      if (event.pointerId !== mousePointer) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      mousePointer = null;
      updateMouse(0);
    }, true);
    for (const type of ["pointercancel", "lostpointercapture"]) {
      button.addEventListener(type, (event) => {
        if (event.pointerId !== mousePointer) return;
        event.stopImmediatePropagation();
        stop();
      }, true);
    }
    button.addEventListener("contextmenu", (event) => {
      if (settings.enabled && settings.mouse) event.preventDefault();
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
      <label class="check"><input type="checkbox" data-mouse> La clé envoie des clics souris</label>
      <button class="physical-key-test" type="button">Tester les contacts</button>
      <p class="physical-key-status" role="status">Sélectionnez le test, puis pressez chaque palette.</p>
      <p class="physical-key-status">En mode clavier, donnez le focus au KEY avec Tab. En mode souris, placez le pointeur sur le KEY.</p>`;
    panel.append(details);
    const enabled = details.querySelector("[data-enable]");
    const reversed = details.querySelector("[data-reverse]");
    const mouse = details.querySelector("[data-mouse]");
    const probe = details.querySelector("button");
    const status = details.querySelector("[role=status]");
    const seen = new Set();
    let testing = false;

    function sync() {
      const next = load();
      if (JSON.stringify(settings) !== JSON.stringify(next)) resets.forEach((stop) => stop());
      settings = next;
      enabled.checked = settings.enabled;
      reversed.checked = settings.reversed;
      mouse.checked = settings.mouse;
    }

    function save() {
      resets.forEach((stop) => stop());
      settings = { enabled: enabled.checked, reversed: reversed.checked, mouse: mouse.checked };
      seen.clear();
      testing = false;
      status.textContent = "Sélectionnez le test, puis pressez chaque palette.";
      try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* Keep the setting in this tab. */ }
    }

    enabled.addEventListener("change", save);
    reversed.addEventListener("change", save);
    mouse.addEventListener("change", save);
    probe.addEventListener("click", () => {
      if (testing) return;
      testing = true;
      seen.clear();
      probe.focus();
      status.textContent = "En attente des deux palettes…";
    });
    probe.addEventListener("blur", () => { testing = false; });
    function detect(mark, source = "") {
      seen.add(mark);
      const name = mark === "." ? "Point détecté" : "Trait détecté";
      const detail = source ? ` (${source})` : "";
      status.textContent = seen.size === 2 ? `Les deux contacts répondent · ${name}${detail}.` : `${name}${detail}. Essayez l’autre palette.`;
    }
    probe.addEventListener("keydown", (event) => {
      const mark = markFor(event.code);
      if (!testing || !mark || event.repeat) return;
      event.preventDefault();
      detect(mark, "clavier");
    });
    probe.addEventListener("pointerdown", (event) => {
      if (!testing || event.pointerType !== "mouse" || (event.button !== 0 && event.button !== 2)) return;
      event.preventDefault();
      detect(orient(event.button === 0 ? "." : "-"), "clic souris");
    });
    probe.addEventListener("contextmenu", (event) => { if (testing) event.preventDefault(); });
    window.addEventListener("storage", (event) => { if (!event.key || event.key === key) sync(); });
    window.addEventListener("pageshow", () => requestAnimationFrame(sync));
    sync();
  }
  window.morsePhysicalKey = { bind };
})();
