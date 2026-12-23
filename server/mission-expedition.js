import { randomInt } from "node:crypto";

const cases = [
  { frequency: 4, call: "GDE", battery: "LS", rail: "B2", tunnel: "RTO", lamp: "R" },
  { frequency: 7, call: "VIG", battery: "SL", rail: "A1", tunnel: "OTR", lamp: "K" },
  { frequency: 3, call: "CAP", battery: "LS", rail: "C3", tunnel: "TRO", lamp: "U" },
  { frequency: 6, call: "GDE", battery: "SL", rail: "C3", tunnel: "TOR", lamp: "K" }
];

const branches = {
  cove: { title: "La crique", entry: "Le ressac couvre vos pas. La batterie est enfermée sous le plancher du dépôt.",
    note: "Batterie de secours récupérée. Elle alimentera la grille et la lanterne." },
  rail: { title: "La voie ferrée", entry: "Les rails débouchent sur un poste de secours. Une ligne alimente encore le phare.",
    note: "Ligne de secours rétablie. Le courant atteint la grille et la lanterne." }
};
const titles = {
  tune: "Le signal dans la nuit", call: "D’où vient l’appel ?", route: "Le pont coupé",
  branch: "L’alimentation de secours", tunnel: "La grille sous la falaise",
  lantern: "La salle des machines", ignite: "Le top départ", rescued: "Le phare répond"
};
const chapters = { tune: 0, call: 0, route: 1, branch: 1, tunnel: 2, lantern: 3, ignite: 3, rescued: 4 };
const villages = [{ id: "jetty", label: "Jetée", plaque: "JET" }, { id: "warehouse", label: "Hangar", plaque: "HAN" }];
const seals = [{ id: "R", label: "Cercle", mark: "○" }, { id: "T", label: "Triangle", mark: "△" }, { id: "O", label: "Deux barres", mark: "Ⅱ" }];
const switches = [
  { id: "A1", label: "A1", detail: "Circuit nord" }, { id: "B2", label: "B2", detail: "Circuit central" },
  { id: "C3", label: "C3", detail: "Circuit sud" }
];
const flashes = [
  { id: "R", label: "Une longue au milieu", mark: "· ━ ·" }, { id: "K", label: "Une brève au milieu", mark: "━ · ━" },
  { id: "U", label: "Deux brèves puis une longue", mark: "· · ━" }
];

export function newExpedition(previous, choose = (available) => available[randomInt(available.length)]) {
  const code = choose(cases.filter((entry) => entry !== previous?.code));
  return { run: (previous?.run ?? 0) + 1, code, step: "tune", tuned: 1, route: null,
    armed: [], visited: [], records: [], mistakes: 0, feedback: "" };
}

export function expeditionOperator({ step }) {
  return chapters[step] >= 3 ? 1 : 0;
}

export function expeditionMessage({ step, route, code }) {
  if (step === "call") return code.call;
  if (step === "branch") return route === "cove" ? code.battery : code.rail;
  if (step === "tunnel") return code.tunnel;
  if (step === "lantern") return code.lamp;
  return null;
}

function optionsFor({ step, route, code }) {
  if (step === "call") return [...villages, { id: "watch", label: "Maison de garde", plaque: code.call }];
  if (step === "route") return [
    { id: "cove", label: "Suivre la crique", detail: "Récupérer une batterie au dépôt côtier." },
    { id: "rail", label: "Longer les rails", detail: "Rétablir la ligne au poste de secours." }
  ];
  if (step === "branch") return route === "rail" ? switches : [
    { id: "L", label: "Levier gauche", mark: "←" }, { id: "S", label: "Levier droit", mark: "→" }
  ];
  if (step === "tunnel") return seals;
  if (step === "lantern") return flashes;
  return [];
}

export function expeditionView(state, role, assisted) {
  const { step, route, code } = state;
  const radio = role === "radio";
  const signal = expeditionMessage(state);
  const useBeacon = step === "call" || step === "lantern";
  const options = radio ? [] : optionsFor(state);
  const instructions = {
    tune: radio ? "Tournez le cadran jusqu’à isoler la balise. Le signal monte en approchant." : "Attendez que la radio isole l’appel. Trois bâtiments portent un indicatif : vous pourrez comparer leurs plaques.",
    call: radio ? "La balise répète son indicatif. Écoutez-le puis transmettez-le avec le KEY." : "Ouvrez le lieu dont la plaque correspond à l’indicatif entendu à la radio.",
    route: radio ? "Le pont a cédé. Votre partenaire choisit le chemin jusqu’à la grille du tunnel." : "Le pont s’est effondré. Choisissez où vous trouverez de quoi alimenter la grille et le phare.",
    branch: route === "cove"
      ? radio ? "Le carnet du dépôt donne l’ordre des leviers, L à gauche et S à droite. Transmettez l’ordre." : "Actionnez les deux leviers du dépôt dans l’ordre donné par la radio."
      : radio ? "Le registre indique quel circuit rejoint le tunnel. Transmettez sa référence." : "Fermez le disjoncteur de la ligne indiquée par la radio.",
    tunnel: radio ? "Le plan du mécanisme utilise R pour le cercle, T pour le triangle et O pour les deux barres. Transmettez l’ordre des trois marques." : "Composez l’ordre des trois marques pour déverrouiller la grille.",
    lantern: radio ? "Vous avez repris la radio au relais. Écoutez les trois impulsions du signal de secours et retransmettez-les." : "Vous avez repris la navigation au relais. Réglez la lanterne sur le rythme transmis par votre partenaire.",
    ignite: radio ? "Donnez le top quand vous êtes prêt. Votre partenaire alimente la lentille depuis la salle des machines." : "Alimentez la lentille. Le phare s’allumera dès que votre partenaire donnera le top radio.",
    rescued: "Le bateau a vu le faisceau et a répondu. L’équipage est en sécurité."
  };
  const focus = { tune: "watch", call: "watch", route: "watch", branch: route, tunnel: "tunnel", lantern: "lighthouse", ignite: "lighthouse", rescued: "lighthouse" }[step];
  const markers = (step === "call" || step === "route") ? options.map(({ id }) => id) : [];
  return {
    run: state.run, step, chapter: chapters[step], title: titles[step],
    focus: !radio && (step === "tune" || step === "call") ? null : focus, route,
    routeTitle: branches[route]?.title ?? "", instructions: instructions[step], options, markers,
    visited: state.visited, records: state.records, feedback: radio ? "" : state.feedback,
    armed: { you: state.armed.includes(role), partner: state.armed.some((member) => member !== role) },
    scene: step === "branch" ? branches[route].entry : "",
    meter: radio && step === "tune" ? { position: state.tuned, strength: Math.max(12, 100 - Math.abs(code.frequency - state.tuned) * 21) } : null,
    beacon: radio && useBeacon ? signal : null,
    message: radio && (!useBeacon || assisted) ? signal : null,
    count: step === "branch" && route === "cove" ? 2 : step === "tunnel" ? 3 : 1
  };
}

export function expeditionHint({ step, route }, role) {
  if (step === "tune") return role === "radio" ? "Essayez les neuf positions. Le voyant atteint son maximum sur la balise." : "La radio doit d’abord régler son cadran.";
  if (step === "call") return role === "radio" ? "Servez-vous de l’alphabet du carnet pour décoder les trois lettres." : "Ouvrez les plaques depuis la carte et comparez leurs trois lettres au signal reçu.";
  if (step === "route") return "Les deux chemins sont praticables. Choisissez celui que vous voulez explorer.";
  if (step === "branch") return route === "cove" ? "L désigne le levier gauche, S le levier droit." : "La référence reçue est également inscrite sous l’un des disjoncteurs.";
  if (step === "tunnel") return "R correspond au cercle, T au triangle et O aux deux barres.";
  if (step === "lantern") return "Comparez directement l’ordre des points et des traits aux trois réglages de la lentille.";
  return "Chacun peut activer sa commande à son rythme. Le phare attend les deux confirmations.";
}

function advance(state, step, place, title, detail) {
  if (place) state.visited.push(place);
  if (title) state.records.push({ title, detail });
  state.step = step;
  state.feedback = "";
  return "advance";
}

export function playExpedition(state, role, payload, radioReady) {
  if (!payload || payload.run !== state.run || payload.step !== state.step) return;
  const { step, code, route } = state;
  const { action, value } = payload;
  if (step === "tune" && role === "radio" && action === "tune") {
    if (!Number.isInteger(value) || value < 1 || value > 9 || value === state.tuned) return;
    state.tuned = value;
    if (value !== code.frequency) return "update";
    return advance(state, "call", null, "Une balise dans la nuit", "La radio a isolé l’appel qui traverse l’île.");
  }
  if (step === "ignite" && action === "arm" && !state.armed.includes(role)) {
    state.armed.push(role);
    if (state.armed.length < 2) return "update";
    return advance(state, "rescued", null, "Lumière sur la baie", "Le phare a guidé le bateau à l’abri.");
  }
  if (role !== "navigation") return;
  if (step === "route" && action === "route" && ["cove", "rail"].includes(value)) {
    state.route = value;
    return advance(state, "branch", value, branches[value].title, branches[value].entry);
  }
  if (!radioReady || action !== "solve" || typeof value !== "string") return;
  const expected = { call: "watch", branch: route === "cove" ? code.battery : code.rail, tunnel: code.tunnel, lantern: code.lamp }[step];
  const allowed = optionsFor(state).map(({ id }) => id);
  const sequence = step === "tunnel" || (step === "branch" && route === "cove");
  if (!expected || !(sequence ? value.length === expected.length && [...value].every((id) => allowed.includes(id)) : allowed.includes(value))) return;
  if (value !== expected) {
    state.mistakes += 1;
    state.feedback = { call: "La plaque ne correspond pas au signal.", branch: "Le courant ne passe pas encore.", tunnel: "Le verrou résiste. Vérifiez l’ordre des marques.", lantern: "La lentille n’a pas reconnu ce rythme." }[step];
    return "update";
  }
  if (step === "call") return advance(state, "route", "watch", "Maison de garde", "La plaque confirme l’origine de l’appel. Le pont principal est impraticable.");
  if (step === "branch") return advance(state, "tunnel", "tunnel", "Courant rétabli", branches[route].note);
  if (step === "tunnel") return advance(state, "lantern", "lighthouse", "Passage ouvert", "Vous traversez le tunnel et échangez vos rôles au relais du phare.");
  return advance(state, "ignite", null, "Lentille réglée", "La salle des machines attend le top radio et la mise sous tension.");
}
