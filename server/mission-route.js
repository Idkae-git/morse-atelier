const landmarks = {
  A2: ["Jetée", "JETEE"], A5: ["Phare", "PHARE"],
  B1: ["Plage", "PLAGE"], B4: ["Pont", "PONT"],
  C2: ["Lisière", "BOIS"], C5: ["Abri", "ABRI"],
  D1: ["Crique", "CRI"], D4: ["Tour de garde", "TOUR"],
  E2: ["Source", "SOURCE"], E5: ["Cairn", "CAIRN"],
  F3: ["Épave", "EPAVE"], F5: ["Antenne", "ANTENNE"]
};

export const MISSION_ROUTES = [
  ["A2", "B4", "D4", "E2", "F5"],
  ["A5", "C5", "C2", "D1", "F3"],
  ["B1", "C2", "D4", "E5", "F5"],
  ["A5", "B4", "D1", "E2", "F3"]
];
const sealWords = ["AZUR", "AMBRE", "NACRE", "SILEX", "BRISE", "CORAIL", "JADE", "ONYX"];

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
    coordinate, name: landmarks[coordinate][0], call: landmarks[coordinate][1],
    seal: index < seals.length ? seals[(index + rotation) % seals.length] : null
  }));
  return {
    notes,
    stages: [
      { title: "Coordonnée directe", rule: "Repérez la ligne et la colonne données par la radio.",
        legs: [{ target: first, message: first }] },
      { title: "Cap et distance", rule: "Partez de la dernière balise trouvée. Appliquez les directions et le nombre de cases transmis.",
        legs: [{ target: second, message: `CAP ${bearings(first, second)}` }] },
      { title: "Repère nommé", rule: "Identifiez dans le carnet le repère nommé après DE, puis suivez les directions depuis sa case.",
        legs: [{ target: third, message: `DE ${notes[anchorIndex].call} ${bearings(coordinates[anchorIndex], third)}` }] },
      { title: "Itinéraire en deux temps", rule: "Partez de la dernière balise et validez le point de passage. Attendez la seconde transmission avant de terminer le trajet.",
        legs: [
          { target: midpoint, message: `VIA ${bearings(third, midpoint)}` },
          { target: fourth, message: `PUIS ${bearings(midpoint, fourth)}` }
        ] },
      { title: "Les scellés du coffre", rule: "Retrouvez dans le carnet les deux scellés transmis. Le premier donne la ligne et le second la colonne du coffre.",
        legs: [{ target: final, message: `CLE ${words[0]} ${words[1]}` }] }
    ]
  };
}
