const landmarks = {
  A2: ["Jetée", "JETEE"], A5: ["Phare", "PHARE"],
  B1: ["Plage", "PLAGE"], B4: ["Pont", "PONT"],
  C2: ["Lisière", "BOIS"], C5: ["Abri", "ABRI"],
  D1: ["Crique", "CRI"], D4: ["Tour de garde", "TOUR"],
  E2: ["Source", "SOURCE"], E5: ["Cairn", "CAIRN"],
  F3: ["Grotte du rivage", "GROTTE"], F5: ["Épave côtière", "EPAVE"]
};

export const MISSION_ROUTES = [
  ["A2", "B4", "D4", "E2", "F5"],
  ["A5", "C5", "C2", "D1", "F3"],
  ["B1", "C2", "D4", "E5", "F5"],
  ["A5", "B4", "D1", "E2", "F3"]
];
const sealWords = ["AZ", "AM", "NA", "SI", "BR", "CO", "JA", "ON"];

function bearings(from, to) {
  const vertical = to.charCodeAt(0) - from.charCodeAt(0);
  const horizontal = Number(to[1]) - Number(from[1]);
  return [
    vertical && `${vertical < 0 ? "N" : "S"}${Math.abs(vertical)}`,
    horizontal && `${horizontal < 0 ? "O" : "E"}${Math.abs(horizontal)}`
  ].filter(Boolean).join(" ");
}

export function buildMissionRoute([first, second, third, fourth, final]) {
  const midpoint = (Number(third[1]) + Number(fourth[1])) % 2 ? third[0] + fourth[1] : fourth[0] + third[1];
  const offset = (Number(first[1]) + Number(third[1]) + Number(fourth[1])) % sealWords.length;
  const words = Array.from({ length: 4 }, (_, index) => sealWords[(offset + index) % sealWords.length]);
  const seals = [
    { word: words[0], axis: "Ligne", value: final[0] },
    { word: words[2], axis: "Colonne", value: String((Number(final[1]) + 2) % 6 + 1) },
    { word: words[3], axis: "Ligne", value: "ABCDEF"[("ABCDEF".indexOf(final[0]) + 3) % 6] },
    { word: words[1], axis: "Colonne", value: final[1] }
  ];
  const rotation = (Number(second[1]) + Number(fourth[1])) % seals.length;
  const coordinates = [first, second, third, fourth, final];
  const anchorIndex = (Number(first[1]) + Number(second[1])) % 2;
  const notes = coordinates.map((coordinate, index) => ({
    coordinate, name: landmarks[coordinate][0], call: landmarks[coordinate][1].slice(0, 2),
    seal: index < seals.length ? seals[(index + rotation) % seals.length] : null
  }));
  return {
    notes,
    stages: [
      { title: "Coordonnée directe", rule: "Repérez la ligne et la colonne données par la radio.",
        legs: [{ target: first, message: first }] },
      { title: "Cap et distance", rule: "Partez de la dernière balise. S1 signifie une case vers le sud.",
        legs: [{ target: second, message: bearings(first, second) }] },
      { title: "Repère nommé", rule: "Repérez les deux premières lettres dans le carnet. Partez de ce repère et suivez le cap.",
        legs: [{ target: third, message: `${notes[anchorIndex].call} ${bearings(coordinates[anchorIndex], third)}` }] },
      { title: "Itinéraire en deux temps", rule: "Partez de la dernière balise et validez le passage. Un deuxième cap vous attend ensuite.",
        legs: [
          { target: midpoint, message: bearings(third, midpoint) },
          { target: fourth, message: bearings(midpoint, fourth) }
        ] },
      { title: "Les scellés du coffre", rule: "Retrouvez dans le carnet les deux scellés transmis. Le premier donne la ligne et le second la colonne du coffre.",
        legs: [{ target: final, message: `${words[0]} ${words[1]}` }] }
    ]
  };
}
