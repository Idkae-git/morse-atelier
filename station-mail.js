import { bindMorseKey, startKeyTone, stopKeyTone } from "./live-key.js";
import { createSignalPlayer, pulsePlan } from "./live-signal-audio.js";
import { decodeRecording, MAX_RECORDING_MS, MAX_RECORDING_PULSES } from "./morse-recording.js";

const STORAGE_KEY = "morse-mail-secret";
const BOX = /^[0-9a-f]{32}$/;

export function bindMailbox(socket, panel, { getAudio, getSettings, onRecording }) {
  const $ = (selector) => panel.querySelector(selector);
  const status = $("#mail-status");
  const composer = $("#mail-form");
  const recipient = $("#mail-recipient");
  const recordButton = $("#mail-record");
  const keyButton = $("#mail-key");
  const player = createSignalPlayer(getAudio, getSettings);
  const list = $("#mail-list");
  let secret = localStorage.getItem(STORAGE_KEY);
  if (!/^[0-9a-f]{64}$/.test(secret ?? "")) secret = null;
  let address = "";
  let records = [];
  let selected = null;
  let recording = null;
  let requestId;
  let armed = false;
  let down;
  let voice;
  let endTimer;
  let previousUp;
  let playback;
  let pending = false;

  function openPanel(compose) {
    if (compose) $("#mail-compose").open = true;
    requestAnimationFrame(() => panel.scrollIntoView({ block: "start" }));
  }

  function link(param, value) {
    const url = new URL(location.pathname, location.origin);
    url.hash = new URLSearchParams({ [param]: value }).toString();
    return url.href;
  }

  async function copy(value, success) {
    try {
      await navigator.clipboard.writeText(value);
      $("#mail-link").hidden = true;
      status.textContent = success;
    } catch {
      const field = $("#mail-link");
      field.value = value;
      field.hidden = false;
      field.focus();
      field.select();
      status.textContent = "Copiez le lien sélectionné.";
    }
  }

  function renderCompose() {
    const count = recording?.timing.length ?? 0;
    composer.toggleAttribute("data-recording", armed);
    recordButton.textContent = armed ? "Arrêter l’enregistrement" : count ? "Recommencer" : "Enregistrer";
    keyButton.disabled = !armed;
    $("#mail-count").textContent = count ? `${count} ${count === 1 ? "impulsion" : "impulsions"}` : "";
    $("#mail-send").disabled = pending || armed || !count || !socket.connected;
    $("#mail-preview").disabled = armed || !count;
    $("#mail-share-recording").disabled = armed || !count;
  }

  function updatePlayback() {
    $("#mail-listen").textContent = playback?.source === "inbox" ? "Arrêter" : "Écouter";
    $("#mail-preview").textContent = playback?.source === "draft" ? "Arrêter" : "Écouter le brouillon";
  }

  function stopPlayback() {
    player.stop();
    playback = null;
    updatePlayback();
  }

  function finishRecording() {
    if (!armed) return;
    clearTimeout(endTimer);
    armed = false;
    key.release();
    onRecording(false);
    renderCompose();
    status.textContent = recording.timing.length ? "Enregistrement prêt." : "Aucune impulsion enregistrée.";
  }

  const key = bindMorseKey(keyButton, {
    getWpm: () => recording?.wpm,
    prepare() { getAudio(); },
    focusedOnly: true,
    onPress() {
      if (!armed) return;
      down = performance.now();
      if (!getSettings().sound) return;
      const context = getAudio();
      if (context.state !== "running") context.resume().catch(() => {});
      voice = startKeyTone(context, getSettings());
    },
    onRelease() {
      stopKeyTone(voice);
      voice = null;
      if (down == null) return;
      const up = performance.now();
      const duration = Math.min(5000, Math.max(1, Math.round(up - down)));
      const gap = previousUp === null ? 0 : Math.max(0, Math.round(down - previousUp));
      const candidate = { ...recording, timing: [...recording.timing, [gap, duration]] };
      previousUp = up;
      down = null;
      if (decodeRecording(candidate)) recording = candidate;
      if (recording.timing.length >= MAX_RECORDING_PULSES) finishRecording();
      renderCompose();
    }
  });

  recordButton.addEventListener("click", () => {
    if (armed) return finishRecording();
    stopPlayback();
    recording = { wpm: getSettings().wpm, timing: [] };
    requestId = globalThis.crypto?.randomUUID?.();
    previousUp = null;
    armed = true;
    status.textContent = "Enregistrement en cours · jusqu’à 35 secondes.";
    onRecording(true);
    renderCompose();
    keyButton.focus();
    endTimer = setTimeout(finishRecording, MAX_RECORDING_MS);
  });

  async function listen(source, value) {
    if (playback?.source === source) return stopPlayback();
    if (!getSettings().sound) {
      status.textContent = "Le son est coupé dans les réglages.";
      return;
    }
    const decoded = decodeRecording(value);
    if (!decoded) return;
    const active = { source };
    playback = active;
    updatePlayback();
    const started = await player.play(pulsePlan(decoded.pulses), 1, stopPlayback);
    if (!started && playback === active) {
      stopPlayback();
      status.textContent = "Le navigateur n’a pas activé l’audio.";
    }
  }

  function showMessage(record) {
    stopPlayback();
    selected = record;
    $("#mail-message").hidden = !record;
    $("#mail-reveal").textContent = "Afficher le décodage";
    $("#mail-decoded").hidden = true;
    if (!record) return;
    $("#mail-message-from").textContent = record.from;
    $("#mail-decoded").textContent = decodeRecording(record.recording)?.decoded ?? "—";
    $("#mail-delete").hidden = !record.id;
  }

  function renderList() {
    const entries = records.map((record) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.className = "quiet";
      button.type = "button";
      const date = new Date(record.sentAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
      button.textContent = `${record.from} · ${date}`;
      button.dataset.message = record.id;
      item.append(button);
      return item;
    });
    list.replaceChildren(...entries);
    $("#mail-empty").hidden = Boolean(entries.length);
    $("#mail-count-inbox").textContent = String(entries.length);
  }

  list.addEventListener("click", (event) => {
    const id = event.target.closest("[data-message]")?.dataset.message;
    const record = records.find((item) => item.id === id);
    if (record) showMessage(record);
  });
  composer.addEventListener("submit", (event) => {
    event.preventDefault();
    if (armed || pending || !recording?.timing.length) return;
    const input = recipient.value.trim();
    let destination = input;
    try { destination = new URLSearchParams(new URL(input).hash.slice(1)).get("boite") || input; } catch {}
    if (!BOX.test(destination)) {
      status.textContent = "Collez l’adresse ou le lien de boîte de votre correspondant.";
      recipient.focus();
      return;
    }
    socket.emit("mail:send", { address: destination, recording, requestId });
    pending = true;
    status.textContent = "Envoi en cours…";
    renderCompose();
  });
  $("#mail-address").addEventListener("click", () => copy(link("boite", address), "Lien de votre boîte copié."));
  $("#mail-preview").addEventListener("click", () => listen("draft", recording));
  $("#mail-listen").addEventListener("click", () => listen("inbox", selected?.recording));
  $("#mail-reveal").addEventListener("click", () => {
    $("#mail-decoded").hidden = !$("#mail-decoded").hidden;
    $("#mail-reveal").textContent = $("#mail-decoded").hidden ? "Afficher le décodage" : "Masquer le décodage";
  });
  $("#mail-delete").addEventListener("click", () => { if (selected?.id) socket.emit("mail:delete", selected.id); });
  $("#mail-share-recording").addEventListener("click", () => {
    if (!recording?.timing.length) return;
    const encoded = btoa(JSON.stringify(recording));
    copy(link("message", encoded), "Lien de lecture copié.");
  });

  function openLink() {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const draftAddress = fragment.get("boite") ?? "";
    const portable = fragment.get("message");
    if (BOX.test(draftAddress)) {
      recipient.value = draftAddress;
      openPanel(true);
    }
    if (!portable) return;
    openPanel(false);
    try {
      if (portable.length > 2800) throw new Error("Signal trop long");
      const value = JSON.parse(atob(portable));
      if (decodeRecording(value)) showMessage({ from: "Message partagé", recording: value });
      else status.textContent = "Ce lien de message est invalide.";
    } catch {
      status.textContent = "Ce lien de message est invalide.";
    }
  }

  socket.on("connect", () => {
    socket.emit("mail:open", secret);
    renderCompose();
  });
  socket.on("disconnect", () => {
    pending = false;
    renderCompose();
  });
  socket.on("mail:address", (box) => {
    secret = box.secret;
    address = box.address;
    localStorage.setItem(STORAGE_KEY, secret);
    $("#mail-address").disabled = false;
    $("#mail-storage").hidden = box.persistent;
  });
  socket.on("mail:messages", (messages) => {
    records = messages;
    if (selected?.id && !records.some(({ id }) => id === selected.id)) showMessage(null);
    renderList();
  });
  socket.on("mail:sent", () => {
    pending = false;
    status.textContent = "Message déposé dans la boîte du correspondant.";
    renderCompose();
  });
  socket.on("protocol:error", ({ code, message }) => {
    if (code !== "MAILBOX") return;
    pending = false;
    status.textContent = message;
    renderCompose();
  });
  window.addEventListener("pagehide", () => { finishRecording(); stopPlayback(); });
  window.addEventListener("hashchange", openLink);
  openLink();
  renderCompose();
}
