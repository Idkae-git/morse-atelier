import { randomInt } from "node:crypto";
import { campaignScenes, INCIDENTS } from "./mission-campaign-scenes.js";
import { CAMPAIGN_PLACES } from "../mission-places.js";

const times = ["23 h 47", "Peu après minuit", "Sous l’île", "La voix de la gardienne", "Dernier appel", "À l’approche du jour", "Premier jour"];
const opposite = { radio: "navigation", navigation: "radio" };

function current(state) { return state.scenes[state.step]; }

export function newExpedition(previous, choose = (available) => available[randomInt(available.length)]) {
  const incident = choose(INCIDENTS.filter((entry) => entry !== previous?.incident));
  return {
    run: (previous?.run ?? 0) + 1, incident, scenes: campaignScenes(incident), step: "tune", tuned: 1,
    choices: {}, visited: ["watch"], records: [], seen: [new Set(), new Set()], archive: [[], []],
    evidence: new Set(), armed: [], mistakes: 0, feedback: "", checkpoints: new Map(), explored: new Map()
  };
}

export function expeditionOperator(state) {
  return [2, 3].includes(current(state).chapter) ? 1 : 0;
}

export function resumeExpedition(state, step) {
  const saved = state.checkpoints.get(step);
  if (!saved) return null;
  const checkpoints = new Map();
  for (const [id, snapshot] of state.checkpoints) {
    checkpoints.set(id, snapshot);
    if (id === step) break;
  }
  return { ...state, ...structuredClone(saved), run: state.run + 1, checkpoints,
    explored: structuredClone(state.explored), armed: [], feedback: "" };
}

function author(state, role) {
  const operator = expeditionOperator(state);
  return role === "radio" ? operator : 1 - operator;
}

function documentKey(state, role, index) {
  return `${state.step}:${role}:${index}`;
}

function hasReading(state, role) {
  return !current(state)[role]?.length || state.seen[author(state, role)].has(documentKey(state, role, 0));
}

export function expeditionMessage(state) {
  return hasReading(state, "radio") ? current(state).signal ?? null : null;
}

function result(state) {
  const { route, depths, rescue, witness } = state.choices;
  const routeActs = {
    cove: "Les couvertures et le matériel du chantier attendent les passagers au refuge.",
    rail: "Le wagon de soin accueille les passagers dès leur débarquement.",
    ridge: "Les guetteurs relaient la nouvelle sur leurs trois mâtures et guident les secours au refuge."
  };
  const rescueActs = {
    basin: "L’Aube a franchi le chenal par ses propres moyens. Les 24 personnes ont débarqué sous le phare.",
    headland: "La vedette a pris les 24 personnes en charge. La capitaine de l’Aube garde le ferry au mouillage jusqu’au matin."
  };
  const forensic = depths === "archive" ? "le registre de l’intendance" : "la déposition de la gardienne";
  let verdict;
  if (witness === "sealed") verdict = state.evidence.size >= 2
    ? ["Le dossier sous scellés", `Vous remettez ${forensic} et deux preuves concordantes au magistrat du port. La déposition de Leïla reste protégée.`]
    : ["Une voix protégée", `Vous confiez ${forensic} au port par la fréquence privée. Leïla pourra choisir quand donner son nom à l’enquête.`];
  else verdict = state.evidence.size >= 2
    ? ["Le signal qui ne s’efface plus", `Le bulletin de l’aube publie ${forensic} avec des éléments indépendants. L’intendance ne peut plus faire passer l’ordre pour une panne.`]
    : ["La parole de Leïla", `Leïla raconte elle-même ce qu’elle a entendu. Votre signal donne une heure et un lieu pour étayer ${forensic} lors de l’enquête.`];
  return { title: verdict[0], detail: [rescueActs[rescue], routeActs[route], verdict[1]].join(" "), evidence: state.evidence.size };
}

export function expeditionView(state, role, assisted) {
  const node = current(state);
  const radio = role === "radio";
  const player = author(state, role);
  const [place, , , art] = CAMPAIGN_PLACES[node.place];
  const signal = radio ? expeditionMessage(state) : null;
  const instructions = node.instructions?.[role] ?? (node.signal
    ? radio ? "Examinez votre document de poste. Relayez le message au KEY, votre partenaire possède les pièces qui permettent de l’interpréter."
      : "Examinez le matériel sur place, puis appliquez le message reçu à vos documents."
    : node.sync ? "Préparez votre commande à votre rythme. Les deux postes doivent confirmer pour avancer."
      : "Consultez les documents de votre poste et échangez vos observations.");
  const answer = !radio && node.answer;
  const options = answer?.options ?? [];
  const visible = new Set([...state.visited, ...(node.markers ?? [])]);
  const focus = state.step === "call" && !radio ? null : node.place;
  return {
    campaign: true, run: state.run, step: state.step, chapter: node.chapter, title: node.title, instructions,
    focus, markers: !radio ? node.markers ?? [] : [], visited: state.visited, visiblePlaces: [...visible],
    records: state.records, archive: state.archive[player], evidence: state.evidence.size,
    sceneCard: { art: node.kind === "finish" ? "rescue" : art, location: `${times[node.chapter]} · ${place}`, title: node.title, text: node.text },
    clauses: (node[role] ?? []).map(({ title, text, proof }, index) => {
      const id = documentKey(state, role, index);
      return { id, title, proof, text: state.seen[player].has(id) ? text : null };
    }),
    feedback: radio ? "" : state.feedback,
    expectsSignal: Boolean(node.signal), beacon: node.beacon ? signal : null,
    compose: Boolean(node.compose && signal), message: node.compose || (node.beacon && !assisted) ? null : signal,
    options, control: node.sync ? { type: "sync", label: node.sync[role] } : answer ? { type: answer.type, label: answer.label, ready: answer.type === "choice" || hasReading(state, role) } : null,
    count: answer?.type === "order" ? answer.answer.length : 1,
    armed: { you: state.armed.includes(role), partner: state.armed.includes(opposite[role]) },
    meter: radio && node.kind === "tune" ? { position: state.tuned, strength: Math.max(12, 100 - Math.abs(state.incident.frequency - state.tuned) * 21) } : null,
    result: node.kind === "finish" ? result(state) : null,
    checkpoints: node.kind === "finish" ? [...state.checkpoints.keys()].map((id) => ({
      id, title: state.scenes[id].title, visited: state.explored.get(id)?.size ?? 0,
      total: state.scenes[id].answer.options.length
    })) : []
  };
}

export function expeditionHint(state, role) {
  const node = current(state);
  if (node.kind === "tune") return "Balayez les neuf positions. La porteuse se verrouille lorsque le niveau atteint son maximum.";
  if (!hasReading(state, role)) return "Ouvrez la première pièce du dossier de ce lieu. Elle vous indique la méthode ou la donnée de départ.";
  if (node.sync) return "Chacun dispose de sa propre commande. Vous pouvez confirmer dans l’ordre qui vous convient.";
  if (node.answer?.type === "choice") return "Relisez les conséquences dans le choix de route, puis décidez ensemble.";
  return role === "radio"
    ? "Vérifiez que le message contient tous les groupes, y compris les chiffres. Le carnet contient l’alphabet Morse."
    : "Le premier document de votre poste indique comment utiliser le message reçu. Rapprochez les mots exacts de ce document.";
}

function advance(state, next, outcome) {
  const node = current(state);
  state.records.push({ place: node.place, title: node.title, detail: outcome ?? node.outcome ?? node.text });
  state.step = next;
  state.feedback = "";
  state.armed = [];
  const place = current(state).place;
  if (state.visited.at(-1) !== place) state.visited.push(place);
  if (current(state).answer?.type === "choice") {
    const { step, choices, visited, records, seen, archive, evidence, mistakes } = state;
    state.checkpoints.set(step, structuredClone({ step, choices, visited, records, seen, archive, evidence, mistakes }));
  }
  return "advance";
}

function inspect(state, role, id) {
  const node = current(state);
  const docs = node[role] ?? [];
  const index = docs.findIndex((_, position) => id === documentKey(state, role, position));
  const player = author(state, role);
  if (index < 0 || state.seen[player].has(id)) return;
  const { title, text, proof } = docs[index];
  state.seen[player].add(id);
  state.archive[player].push({ id, title, detail: text, proof, place: CAMPAIGN_PLACES[node.place][0] });
  if (proof) state.evidence.add(id);
  return "update";
}

function evaluate(answer, value) {
  if (answer.type === "dial") {
    if (typeof value !== "string" || !/^\d{1,4}$/.test(value)) return null;
    return answer.answer.length === 4 ? value === answer.answer : Number(value) === Number(answer.answer);
  }
  if (answer.type === "order") {
    if (!Array.isArray(value) || value.length !== answer.answer.length || !value.every((id) => answer.options.some((option) => option.id === id))) return null;
    return value.every((id, index) => id === answer.answer[index]);
  }
  if (!answer.options.some((option) => option.id === value)) return null;
  return answer.type === "choice" || value === answer.answer;
}

export function playExpedition(state, role, payload, radioReady) {
  if (!payload || payload.run !== state.run || payload.step !== state.step) return;
  const node = current(state);
  const { action, value } = payload;
  if (action === "inspect") return inspect(state, role, value);
  if (node.kind === "tune" && role === "radio" && action === "tune") {
    if (!Number.isInteger(value) || value < 1 || value > 9 || value === state.tuned) return;
    state.tuned = value;
    return value === state.incident.frequency ? advance(state, node.next, "La balise Aube émerge des parasites. Le signal est stable.") : "update";
  }
  if (node.sync && action === "arm" && !state.armed.includes(role)) {
    state.armed.push(role);
    return state.armed.length === 2 ? advance(state, node.next) : "update";
  }
  if (!node.answer || role !== "navigation" || action !== "solve") return;
  if (node.signal && (!radioReady || !hasReading(state, role))) return;
  const correct = evaluate(node.answer, value);
  if (correct === null) return;
  if (!correct) {
    state.mistakes += 1;
    state.feedback = "Le réglage ne correspond pas. Vérifiez le message et le document de ce lieu.";
    return "update";
  }
  if (node.answer.type === "choice") {
    const { label, detail } = node.answer.options.find((option) => option.id === value);
    state.choices[node.answer.flag] = value;
    if (!state.explored.has(state.step)) state.explored.set(state.step, new Set());
    state.explored.get(state.step).add(value);
    return advance(state, node.exits?.[value] ?? node.next, `${label}. ${detail}`);
  }
  return advance(state, node.next);
}
