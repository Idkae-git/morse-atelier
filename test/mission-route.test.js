import assert from "node:assert/strict";
import test from "node:test";
import { buildMissionRoute, MISSION_ROUTES } from "../server/mission-route.js";
import { MORSE } from "../server/morse-alphabet.js";

function follow(from, bearings) {
  const rows = "ABCDEF";
  const shifts = { N: [-1, 0], E: [0, 1], S: [1, 0], O: [0, -1] };
  let row = rows.indexOf(from[0]);
  let column = Number(from[1]);
  for (const [direction, steps] of bearings) {
    const [vertical, horizontal] = shifts[direction];
    row += vertical * Number(steps);
    column += horizontal * Number(steps);
    assert(row >= 0 && row < rows.length && column >= 1 && column <= 6);
  }
  return rows[row] + column;
}

test("every expedition can be solved using only the transmissions and unlocked notebook entries", () => {
  for (const route of MISSION_ROUTES) {
    const { notes, stages } = buildMissionRoute(route);
    const [direct, compass, landmark, itinerary, chest] = stages;
    assert.equal(direct.legs[0].message, route[0]);
    assert.equal(follow(route[0], compass.legs[0].message.split(" ").slice(1)), route[1]);
    const [, call, ...bearings] = landmark.legs[0].message.split(" ");
    const anchor = notes.slice(0, 2).find((note) => note.call === call);
    assert(anchor);
    assert.equal(follow(anchor.coordinate, bearings), route[2]);
    const [via, then] = itinerary.legs;
    assert.equal(follow(route[2], via.message.split(" ").slice(1)), via.target);
    assert(!route.includes(via.target));
    assert.equal(follow(via.target, then.message.split(" ").slice(1)), route[3]);
    const [, rowWord, colWord] = chest.legs[0].message.split(" ");
    const seals = notes.slice(0, 4).map(({ seal }) => seal);
    assert.equal(new Set(seals.map(({ word }) => word)).size, 4);
    const row = seals.find(({ word }) => word === rowWord);
    const column = seals.find(({ word }) => word === colWord);
    assert.equal(row.axis, "Ligne");
    assert.equal(column.axis, "Colonne");
    assert.equal(row.value + column.value, route[4]);
    for (const stage of stages) {
      for (const { message } of stage.legs) {
        const pulses = [...message.replaceAll(" ", "")].reduce((count, char) => count + MORSE[char].length, 0);
        assert(pulses <= 120);
      }
    }
  }
});
