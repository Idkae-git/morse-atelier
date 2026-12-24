export function bindMorseKey(button, { onPress, onRelease, focusedOnly = false, getWpm, prepare }) {
  let source = null;

  function press(input) {
    if (source !== null || button.disabled) return false;
    source = input;
    button.classList.add("pressed");
    onPress();
    return true;
  }

  function release(send = true) {
    if (source === null) return;
    source = null;
    button.classList.remove("pressed");
    onRelease(send);
  }

  const pointerSource = (event) => `pointer:${event.pointerId}`;
  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || source !== null || button.disabled) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    press(pointerSource(event));
    if (event.pointerType === "touch" && document.documentElement.dataset.keyVibration === "true") navigator.vibrate?.(12);
  });
  button.addEventListener("contextmenu", (event) => event.preventDefault());
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
    button.addEventListener(name, (event) => {
      if (source === pointerSource(event)) release();
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event.code !== "Space" || button.disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    if (focusedOnly && event.target !== button) return;
    if (event.target !== button && event.target instanceof Element &&
      event.target.closest("input, textarea, select, button, summary, a, [contenteditable], [tabindex]")) return;
    event.preventDefault();
    if (!event.repeat) press("keyboard");
  });
  document.addEventListener("keyup", (event) => {
    if (event.code !== "Space" || source !== "keyboard") return;
    event.preventDefault();
    release();
  });
  window.addEventListener("blur", () => release());
  window.addEventListener("pagehide", () => release());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) release();
  });
  const hardware = getWpm && window.morsePhysicalKey?.bind(button, {
    getWpm, prepare,
    onPress: () => press("physical"),
    onRelease: (send) => { if (source === "physical") release(send); }
  });
  return {
    release: () => { hardware?.stop(); release(); },
    cancel: () => { hardware?.stop(false); release(false); }
  };
}

export function bindMobileKeySettings(container) {
  const hand = container.querySelector("select");
  const vibration = container.querySelector("input");
  const root = document.documentElement;
  function load() {
    const saved = localStorage.getItem("morse-key-hand");
    hand.value = saved === "left" || saved === "right" ? saved : "full";
    vibration.checked = localStorage.getItem("morse-key-vibration") === "true";
    root.dataset.keyHand = hand.value;
    root.dataset.keyVibration = String(vibration.checked);
  }
  hand.addEventListener("change", () => {
    localStorage.setItem("morse-key-hand", hand.value);
    root.dataset.keyHand = hand.value;
  });
  vibration.addEventListener("change", () => {
    localStorage.setItem("morse-key-vibration", String(vibration.checked));
    root.dataset.keyVibration = String(vibration.checked);
  });
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === "morse-key-hand" || event.key === "morse-key-vibration") load();
  });
  load();
}

export function createKeySender(socket, eventName) {
  let sessionId = null;
  let sequence = 0;
  socket.on("station:session", (session) => {
    sessionId = session.sessionId;
    sequence = session.sequence;
  });
  socket.on("disconnect", () => {
    sessionId = null;
    sequence = 0;
  });
  return (state) => {
    if (socket.connected && sessionId) {
      socket.emit(eventName, { state, timestamp: performance.now(), sequence: ++sequence, sessionId });
    }
  };
}

export function startKeyTone(context, { tone }, startAt, destination) {
  return window.morseAudio.startTone(context, tone, startAt, destination);
}

export function stopKeyTone(voice, when) {
  window.morseAudio.stopTone(voice, when);
}
