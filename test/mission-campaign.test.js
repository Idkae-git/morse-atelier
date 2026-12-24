import test from "node:test";
import assert from "node:assert/strict";
import { expeditionMessage, expeditionOperator, expeditionView, newExpedition, playExpedition, resumeExpedition } from "../server/mission-campaign.js";
import { MORSE } from "../server/morse-alphabet.js";

const answers = {
  call: "watch", manifest: "24",
  "cove-lock": ["water", "lock", "pump"], "cove-freight": "14", "cove-lights": ["blue", "white", "amber"],
  "rail-current": "west", "rail-order": ["motor", "water", "care", "brake"], "rail-timetable": "2331",
  "ridge-bearing": "east", "ridge-weather": "981", "ridge-mirrors": ["brass", "blue", "clear"],
  relay: "copper", "archive-date": "2309", "archive-film": ["departure", "order", "dark"],
  "cistern-depth": "5", "cistern-valves": ["isol", "vent", "open"],
  shoals: "south", "basin-lights": ["left", "sea", "sea", "dock"], "basin-window": "0016",
  "headland-flags": ["short", "long", "short", "long"], "headland-course": "105", roll: "10"
};

function playScenario({ route, depths, rescue, witness, collect, incident }) {
  const state = newExpedition(null, (available) => available[incident]);
  const decision = { routes: route, depths, witness, dispatch: rescue, tide: ["0030", "0110"][incident] };
  const reached = [];
  function send(role, action, value, ready = false) {
    return playExpedition(state, role, { run: state.run, step: state.step, action, value }, ready);
  }

  while (state.step !== "rescued") {
    const step = state.step;
    assert(!reached.includes(step), `Cycle at ${step}`);
    reached.push(step);
    const radio = expeditionView(state, "radio", false);
    const navigator = expeditionView(state, "navigation", false);
    if (navigator.expectsSignal) {
      assert.equal(expeditionMessage(state), null, step);
      assert.equal(navigator.message, null);
      assert.equal(navigator.beacon, null);
      assert.equal(radio.clauses[0].text, null);
      assert.equal(send("navigation", "inspect", radio.clauses[0].id), undefined);
      assert.equal(send("navigation", "solve", decision[step] ?? answers[step], true), undefined);
    }
    for (const [role, view] of [["radio", radio], ["navigation", navigator]]) {
      for (const doc of view.clauses) {
        if (doc.proof && !collect) continue;
        assert.equal(send(role, "inspect", doc.id), "update");
        assert.ok(expeditionView(state, role, false).clauses.find(({ id }) => id === doc.id)?.text);
      }
    }
    if (radio.meter) {
      assert.equal(send("radio", "tune", [4, 7][incident]), "advance");
    } else if (radio.control?.type === "sync") {
      assert.equal(send("navigation", "arm"), "update");
      assert.equal(send("navigation", "arm"), undefined);
      assert.equal(send("radio", "arm"), "advance");
    } else {
      const expected = decision[step] ?? answers[step];
      assert(expected, `Missing answer for ${step}`);
      if (navigator.expectsSignal) {
        const message = expeditionMessage(state);
        assert(message && [...message.replaceAll(" ", "")].every((letter) => MORSE[letter]), step);
        assert.equal(send("navigation", "solve", expected), undefined);
      }
      assert.equal(send("navigation", "solve", expected, true), "advance", step);
    }
  }

  assert.equal(state.mistakes, 0);
  assert(reached.length >= 20);
  assert.equal(expeditionOperator({ ...state, step: "relay" }), 1);
  assert.equal(expeditionOperator({ ...state, step: "shoals" }), 0);
  const completed = expeditionView(state, "navigation", true);
  assert.deepEqual(state.choices, { route, depths, witness, rescue });
  assert(completed.visited.includes(route));
  assert(completed.visited.includes(depths));
  assert(completed.visited.includes(rescue));
  assert.equal(completed.result.evidence, collect ? 3 : 0);
  return { title: completed.result.title, state };
}

test("all combinations of approach, investigation and rescue are solvable without hints", () => {
  const endings = new Set();
  for (const route of ["cove", "rail", "ridge"]) {
    for (const depths of ["archive", "cistern"]) {
      for (const rescue of ["basin", "headland"]) {
        for (const witness of ["public", "sealed"]) {
          for (const collect of [true, false]) {
            for (const incident of [0, 1]) {
              endings.add(playScenario({ route, depths, rescue, witness, collect, incident }).title);
            }
          }
        }
      }
    }
  }
  assert.equal(endings.size, 4);
});

test("replaying a bifurcation restores its documents, role and plot without mixing branches", () => {
  const { state } = playScenario({ route: "cove", depths: "archive", rescue: "basin", witness: "public", collect: true, incident: 0 });
  assert.deepEqual(expeditionView(state, "navigation", true).checkpoints.map(({ id }) => id), ["routes", "depths", "witness", "dispatch"]);
  const copy = resumeExpedition(state, "depths");
  assert.equal(copy.run, state.run + 1);
  assert.equal(expeditionOperator(copy), 1);
  assert.deepEqual(copy.choices, { route: "cove" });
  assert.equal(copy.evidence.size, 2);
  assert.equal(copy.visited.includes("archive"), false);
  assert.equal(resumeExpedition(copy, "dispatch"), null);
  const payload = { step: "depths", action: "solve", value: "cistern" };
  assert.equal(playExpedition(copy, "navigation", { ...payload, run: state.run }, false), undefined);
  assert.equal(playExpedition(copy, "navigation", { ...payload, run: copy.run }, false), "advance");
  assert.equal(copy.step, "cistern-depth");
  assert.equal(copy.explored.get("depths").size, 2);
  assert.equal(state.choices.depths, "archive");
});
