export function bindStationCalls(socket, panel, stationList, incoming, stationId) {
  const queue = panel.querySelector("ol");
  const turn = panel.querySelector("[data-turn]");
  const status = panel.querySelector("[role=status]");
  let queued = false;
  let callId = null;

  function render(entries) {
    queued = entries.some(({ id }) => id === stationId());
    turn.textContent = queued ? "Retirer ma demande" : "Demander la parole";
    turn.setAttribute("aria-pressed", String(queued));
    queue.replaceChildren(...entries.map(({ callsign, id }) => {
      const item = document.createElement("li");
      item.textContent = id === stationId() ? `${callsign} · vous` : callsign;
      return item;
    }));
    queue.hidden = !entries.length;
  }
  function reset() {
    render([]);
    callId = null;
    incoming.hidden = true;
    status.textContent = "";
  }
  turn.addEventListener("click", () => socket.emit("radio:queue-set", !queued));
  stationList.addEventListener("click", (event) => {
    const id = event.target.closest("[data-call-station]")?.dataset.callStation;
    if (id) socket.emit("radio:call", id);
  });
  incoming.addEventListener("click", (event) => {
    const answer = event.target.closest("[data-answer]")?.dataset.answer;
    if (answer && callId) socket.emit("radio:respond", { id: callId, ready: answer === "ready" });
  });
  socket.on("radio:queue", render);
  socket.on("radio:incoming", ({ id, callsign }) => {
    callId = id;
    incoming.querySelector("strong").textContent = `${callsign} vous appelle`;
    incoming.hidden = false;
  });
  socket.on("radio:call-closed", ({ id }) => {
    if (id !== callId) return;
    callId = null;
    incoming.hidden = true;
  });
  socket.on("radio:call-result", (result) => {
    status.textContent = {
      pending: `Appel envoyé à ${result.callsign}…`,
      ready: `${result.callsign} est prêt à échanger.`,
      declined: `${result.callsign} a décliné l’appel.`,
      expired: `${result.callsign} n’a pas répondu.`,
      gone: "L’appel a pris fin."
    }[result.status];
  });
  socket.on("protocol:error", ({ code, message }) => {
    if (code === "RADIO_CALL") status.textContent = message;
  });
  socket.on("channel:status", (event) => { if (event.joined) reset(); });
  socket.on("disconnect", reset);
}
