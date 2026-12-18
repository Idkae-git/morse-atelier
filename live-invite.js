export function bindChannelInvite(socket, container) {
  const button = container.querySelector("button");
  const status = container.querySelector("[role=status]");
  const field = container.querySelector("input");
  const fragment = new URLSearchParams(location.hash.slice(1));
  const channelId = fragment.get("canal");
  const invite = fragment.get("invitation");
  let link = "";
  let handled = false;
  let joining = false;

  if (channelId) status.textContent = "Entrez votre indicatif pour rejoindre le canal de l’invitation.";

  function showJoined() {
    joining = false;
    status.textContent = "Canal rejoint via l’invitation.";
  }

  socket.on("channel:status", (event) => {
    if (!event.joined) return;
    const url = new URL(location.pathname, location.origin);
    const shared = new URLSearchParams({ canal: event.channelId });
    if (event.invite) shared.set("invitation", event.invite);
    url.hash = shared.toString();
    link = url.href;
    field.hidden = true;
    button.disabled = false;
    if (joining && event.channelId === channelId) showJoined();
    else if (!joining && (!channelId || handled)) status.textContent = "";
  });

  socket.on("station:joined", (station) => {
    if (!channelId || handled) return;
    handled = true;
    if (channelId === station.channelId) showJoined();
    else {
      joining = true;
      status.textContent = "Connexion au canal de l’invitation…";
      socket.emit("channel:join", { channelId, ...(invite ? { invite } : {}) });
    }
  });

  socket.on("protocol:error", ({ code }) => {
    if (!joining || !["ACCESS_DENIED", "CHANNEL_NOT_FOUND", "INVALID_CHANNEL", "INVALID_INVITE"].includes(code)) return;
    joining = false;
    status.textContent = "Ce lien d’invitation est invalide ou le canal est fermé.";
  });

  socket.on("disconnect", () => {
    button.disabled = true;
    field.hidden = true;
    handled = false;
    joining = false;
    status.textContent = "";
  });

  button.addEventListener("click", async () => {
    const copiedLink = link;
    try {
      await navigator.clipboard.writeText(copiedLink);
      if (copiedLink === link && !button.disabled) {
        field.hidden = true;
        status.textContent = "Lien d’invitation copié.";
      }
    } catch {
      if (copiedLink !== link || button.disabled) return;
      field.value = copiedLink;
      field.hidden = false;
      field.focus();
      field.select();
      status.textContent = "Copiez le lien ci-dessous pour inviter quelqu’un.";
    }
  });
}
