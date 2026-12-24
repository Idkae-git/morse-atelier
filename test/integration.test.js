import test from "node:test";
import assert from "node:assert/strict";
import { io as createClient } from "socket.io-client";
import { createMorseServer } from "../server/app.js";
import { MORSE } from "../server/morse-alphabet.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const once = (socket, event, timeout = 2500) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { socket.off(event, handler); reject(new Error(`Timeout: ${event}`)); }, timeout);
  const handler = (payload) => { clearTimeout(timer); resolve(payload); };
  socket.once(event, handler);
});
const waitFor = (socket, event, predicate = () => true, timeout = 3000) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { socket.off(event, handler); reject(new Error(`Timeout: ${event}`)); }, timeout);
  const handler = (payload) => { if (!predicate(payload)) return; clearTimeout(timer); socket.off(event, handler); resolve(payload); };
  socket.on(event, handler);
});

async function setup(t, realtime = {}) {
  const server = createMorseServer({ realtime: { idleMs: 180, decodeGraceMs: 15, networkToleranceMs: 1000, ...realtime } });
  await new Promise((resolve) => server.httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = server.httpServer.address();
  const clients = [];
  const connect = async (callsign) => {
    const client = createClient(`http://127.0.0.1:${port}`, { transports: ["websocket"], reconnection: false });
    clients.push(client);
    const sessionPromise = once(client, "station:session");
    await once(client, "connect");
    const session = await sessionPromise;
    const joinedPromise = once(client, "station:joined");
    client.emit("station:join", { callsign });
    const joined = await joinedPromise;
    return { client, session, joined, sequence: 0, clock: 1000 };
  };
  t.after(async () => {
    clients.forEach((client) => client.disconnect());
    await new Promise((resolve) => server.io.close(resolve));
    if (server.httpServer.listening) await new Promise((resolve) => server.httpServer.close(resolve));
  });
  return { server, connect };
}

function key(station, state, advance = 0, extra = {}) {
  station.clock += advance;
  station.client.emit("key:state", { state, timestamp: station.clock, sequence: ++station.sequence, sessionId: station.session.sessionId, ...extra });
}

function raceKey(station, state, advance = 0) {
  station.clock += advance;
  station.client.emit("race:key", { state, timestamp: station.clock, sequence: ++station.sequence, sessionId: station.session.sessionId });
}

async function enterRace(station, count) {
  const joined = waitFor(station.client, "race:state", (race) => race.players.length === count);
  station.client.emit("race:join");
  return joined;
}

function sendRaceText(station, text) {
  for (const [wordIndex, word] of text.split(" ").entries()) {
    for (const [letterIndex, letter] of [...word].entries()) {
      for (const [markIndex, mark] of [...MORSE[letter]].entries()) {
        const gap = markIndex ? 100 : letterIndex ? 300 : wordIndex ? 700 : 100;
        raceKey(station, 1, gap);
        raceKey(station, 0, mark === "." ? 100 : 300);
      }
    }
  }
}

function transmitMission(station, message, unit = 100) {
  for (const [wordIndex, word] of message.split(" ").entries()) {
    for (const [letterIndex, character] of [...word].entries()) {
      for (const [markIndex, mark] of [...MORSE[character]].entries()) {
        const emit = (state, advance) => {
          station.clock += advance * unit;
          station.client.emit("mission:key", {
            state, timestamp: station.clock, sequence: ++station.sequence, sessionId: station.session.sessionId
          });
        };
        emit(1, markIndex ? 1 : letterIndex ? 3 : wordIndex ? 7 : 1);
        emit(0, mark === "-" ? 3 : 1);
      }
    }
  }
}

test("the mission validates progressive messages and checkpoints, swaps roles and reconnects a reserved seat", async (t) => {
  const route = ["A2", "B4", "D4", "E2", "F5"];
  const { connect } = await setup(t, { pickMissionRoute: () => route, maxEventsPerSecond: 1000 });
  let alice = await connect("ALICE");
  const bob = await connect("BOB");
  const observer = await connect("OBSERVER");
  const created = once(alice.client, "mission:joined");
  alice.client.emit("mission:create", { name: "ALICE", assisted: false });
  const { id, seat } = await created;
  const aliceActive = waitFor(alice.client, "mission:state", (state) => state.phase === "active");
  const bobActive = waitFor(bob.client, "mission:state", (state) => state.phase === "active");
  const bobJoin = once(bob.client, "mission:joined");
  bob.client.emit("mission:join", { id, name: "BOB" });
  await bobJoin;
  assert.equal((await aliceActive).message, "A2");
  assert.equal((await bobActive).message, null);
  const full = once(observer.client, "protocol:error");
  observer.client.emit("mission:join", { id, name: "OBSERVER" });
  assert.match((await full).message, /attribuées/);
  const pause = waitFor(bob.client, "mission:state", (state) => state.phase === "paused");
  alice.client.disconnect();
  await pause;
  alice = await connect("ALICE");
  const returned = waitFor(alice.client, "mission:state", (state) => state.phase === "active");
  alice.client.emit("mission:join", { id, seat });
  assert.equal((await returned).player, 0);

  const leaked = [];
  bob.client.on("mission:decoded", (decoded) => leaked.push(decoded));
  const transmissions = [
    { index: 0, message: "A2", coordinate: "A2" },
    { index: 1, message: "S1 E2", coordinate: "B4" },
    { index: 2, message: "JE S3 E2", coordinate: "D4" },
    { index: 3, message: "S1", coordinate: "E4", passage: true },
    { index: 3, message: "O2", coordinate: "E2" },
    { index: 4, message: "AZ AM", coordinate: "F5" }
  ];
  for (const [packet, { index, message, coordinate, passage }] of transmissions.entries()) {
    const [radio, navigator] = index % 2 === 0 ? [alice, bob] : [bob, alice];
    if (packet === 0) {
      const hint = waitFor(navigator.client, "mission:state", (state) => Boolean(state.hint));
      navigator.client.emit("mission:hint");
      assert.equal((await hint).penalty, 15);
    }
    if (index === 1) {
      const bypass = waitFor(radio.client, "mission:decoded", (decoded) => decoded === "B4");
      transmitMission(radio, "B4");
      await bypass;
      const rejectedGuess = once(navigator.client, "mission:clear");
      navigator.client.emit("mission:guess", "B4");
      radio.client.emit("mission:clear");
      await rejectedGuess;
    }
    const ready = waitFor(navigator.client, "mission:state", (state) => state.radioReady);
    transmitMission(radio, message);
    const authorized = await ready;
    assert.equal(authorized.role, "navigation");
    assert.equal(authorized.message, null);
    if (index === 0) {
      assert.deepEqual(leaked, []);
      const wrong = waitFor(navigator.client, "mission:state", (state) => state.wrong.includes("F6"));
      navigator.client.emit("mission:guess", "F6");
      assert.equal((await wrong).penalty, 25);
    }
    const solved = waitFor(navigator.client, "mission:state", (state) =>
      passage ? state.stage?.leg === 1 : state.found.length === index + 1);
    navigator.client.emit("mission:guess", coordinate);
    const state = await solved;
    if (passage) {
      assert.equal(state.passage, "E4");
      assert.equal(state.found.length, index);
      assert.equal(state.role, "navigation");
      assert.equal(state.radioReady, false);
      continue;
    }
    assert.deepEqual(state.found, route.slice(0, index + 1));
    if (index < route.length - 1) {
      assert.equal(state.role, "radio");
      assert.equal(state.message, transmissions[packet + 1].message);
      assert.equal(state.trail.length, index + 1);
    } else {
      assert.equal(state.phase, "finished");
      assert.equal(state.errors, 1);
      assert.equal(state.penalty, 25);
      assert.deepEqual(state.trail.filter(({ seal }) => seal?.word === "AZ" || seal?.word === "AM")
        .map(({ seal }) => seal.value).sort(), ["5", "F"]);
    }
  }
});

test("a mission can be joined by its short code without taking a reserved seat", async (t) => {
  const { connect } = await setup(t);
  const host = await connect("VIGIE");
  const guest = await connect("CAP");
  const observer = await connect("JETEE");
  const created = once(host.client, "mission:joined");
  host.client.emit("mission:create", { scenario: "last-signal", name: "VIGIE" });
  const { id, code, seat: hostSeat } = await created;
  assert.match(code, /^[2-9A-HJ-NP-Z]{6}$/);

  const invalid = once(guest.client, "protocol:error");
  guest.client.emit("mission:join", { code: "abc", name: "CAP" });
  assert.match((await invalid).message, /six caractères/);
  const missing = once(guest.client, "protocol:error");
  const wrongCode = (code[0] === "A" ? "B" : "A") + code.slice(1);
  guest.client.emit("mission:join", { code: wrongCode, name: "CAP" });
  assert.match((await missing).message, /Aucune expédition/);

  const joined = once(guest.client, "mission:joined");
  const active = waitFor(host.client, "mission:state", (state) => state.phase === "active");
  guest.client.emit("mission:join", { code: ` ${code.slice(0, 3).toLowerCase()} - ${code.slice(3).toLowerCase()} `, name: "CAP" });
  const admission = await joined;
  assert.equal(admission.id, id);
  assert.notEqual(admission.seat, hostSeat);
  assert.deepEqual((await active).players.map(({ name }) => name), ["VIGIE", "CAP"]);

  const paused = waitFor(host.client, "mission:state", (state) => state.phase === "paused");
  guest.client.disconnect();
  await paused;
  const full = once(observer.client, "protocol:error");
  observer.client.emit("mission:join", { code, name: "JETEE", reconnect: true });
  assert.match((await full).message, /attribuées/);
  const returning = await connect("CAP");
  const resumed = once(returning.client, "mission:joined");
  returning.client.emit("mission:join", { id, seat: admission.seat });
  assert.equal((await resumed).seat, admission.seat);

  const reloaded = await connect("CAP");
  const duplicate = once(reloaded.client, "protocol:error");
  reloaded.client.emit("mission:join", { id, seat: admission.seat });
  assert.match((await duplicate).message, /autre fenêtre/);
  const replaced = once(returning.client, "mission:closed");
  const reconnected = once(reloaded.client, "mission:joined");
  reloaded.client.emit("mission:join", { id, seat: admission.seat, reconnect: true });
  assert.match(await replaced, /place a été reprise/);
  assert.equal((await reconnected).seat, admission.seat);

  const closed = once(reloaded.client, "mission:closed");
  host.client.emit("mission:leave");
  await closed;
  const expired = once(observer.client, "protocol:error");
  observer.client.emit("mission:join", { code, name: "JETEE" });
  assert.match((await expired).message, /Aucune expédition/);
});

test("the campaign links the received call to a private document and the correct location", async (t) => {
  const { connect } = await setup(t, { pickExpeditionCase: (cases) => cases[0], maxEventsPerSecond: 1000 });
  const radio = await connect("VIGIE");
  const navigator = await connect("CAP");
  const created = once(radio.client, "mission:joined");
  radio.client.emit("mission:create", { scenario: "island-voices", name: "VIGIE" });
  const { code } = await created;
  const tuning = waitFor(radio.client, "mission:state", (state) => state.phase === "active");
  navigator.client.emit("mission:join", { code, name: "CAP" });
  const { adventure: { run } } = await tuning;
  const act = (station, step, action, value) => station.client.emit("mission:act", { run, step, action, value });
  const beacon = waitFor(radio.client, "mission:state", (state) => state.adventure.step === "call");
  const terrain = waitFor(navigator.client, "mission:state", (state) => state.adventure.step === "call");
  act(radio, "tune", "tune", 4);
  const radioView = (await beacon).adventure;
  const navView = (await terrain).adventure;
  assert.equal(radioView.beacon, null);
  assert.equal(navView.beacon, null);
  const navRead = waitFor(navigator.client, "mission:state", (state) => state.adventure.clauses[0].text);
  act(navigator, "call", "inspect", navView.clauses[0].id);
  assert.match((await navRead).adventure.clauses[0].text, /AUBE nº 17/);
  const unlocked = waitFor(radio.client, "mission:state", (state) => state.adventure.beacon === "AUBE 17");
  act(radio, "call", "inspect", radioView.clauses[0].id);
  await unlocked;
  act(navigator, "call", "solve", "watch");
  const received = waitFor(navigator.client, "mission:state", (state) => state.radioReady);
  transmitMission(radio, "AUBE 17", 120);
  assert.equal((await received).adventure.step, "call");
  const next = waitFor(navigator.client, "mission:state", (state) => state.adventure.step === "tide");
  act(navigator, "call", "solve", "watch");
  assert.equal((await next).adventure.records.at(-1).title, "Les arrivées de la nuit");
});

for (const route of ["cove", "rail"]) {
  test(`the Last Signal stays in sync at both posts along the ${route} route`, async (t) => {
    const assisted = route === "cove";
    const choose = (cases) => cases[0];
    const { connect } = await setup(t, { pickExpeditionCase: choose, maxEventsPerSecond: 1000 });
    const radio = await connect("VIGIE");
    let navigator = await connect("CAP");
    const room = once(radio.client, "mission:joined");
    radio.client.emit("mission:create", { scenario: "last-signal", assisted, name: "VIGIE" });
    const { id } = await room;
    const joined = once(navigator.client, "mission:joined");
    const tuning = waitFor(radio.client, "mission:state", (state) => state.phase === "active");
    navigator.client.emit("mission:join", { id, name: "CAP" });
    const { seat } = await joined;
    const first = await tuning;
    const { run } = first.adventure;
    const act = (station, step, action, value, runId = run) => station.client.emit("mission:act", { run: runId, step, action, value });
    const atStep = (station, step) => waitFor(station.client, "mission:state", (state) => state.adventure?.step === step);
    const passSignal = async (operator, listener, message) => {
      const ready = waitFor(listener.client, "mission:state", (state) => state.radioReady);
      transmitMission(operator, message, assisted ? 120 : 100);
      return ready;
    };

    assert.equal(first.adventure.meter.position, 1);
    assert.equal(first.adventure.beacon, null);
    act(navigator, "tune", "tune", 4);
    const reading = waitFor(radio.client, "mission:state", (state) => state.adventure?.meter?.position === 3);
    act(radio, "tune", "tune", 3);
    await reading;
    const called = atStep(navigator, "call");
    const source = atStep(radio, "call");
    act(radio, "tune", "tune", 4);
    assert.equal((await source).adventure.message, assisted ? "GDE" : null);
    assert.equal((await called).adventure.beacon, null);
    act(navigator, "call", "solve", "watch");
    const callReady = await passSignal(radio, navigator, "GDE");
    assert.equal(callReady.adventure.step, "call");
    const wrong = waitFor(navigator.client, "mission:state", (state) => state.errors === 1);
    act(navigator, "call", "solve", "jetty");
    assert.match((await wrong).adventure.feedback, /plaque/);
    const decision = atStep(radio, "route");
    act(navigator, "call", "solve", "watch");
    await decision;
    const explored = atStep(navigator, "branch");
    act(navigator, "route", "route", route);
    assert.equal((await explored).adventure.route, route);
    await passSignal(radio, navigator, route === "cove" ? "LS" : "B2");
    const tunnel = atStep(radio, "tunnel");
    act(navigator, "branch", "solve", route === "cove" ? "LS" : "B2");
    await tunnel;
    await passSignal(radio, navigator, "RTO");

    const paused = waitFor(radio.client, "mission:state", (state) => state.phase === "paused");
    navigator.client.disconnect();
    await paused;
    navigator = await connect("CAP");
    const resumed = waitFor(navigator.client, "mission:state", (state) => state.phase === "active");
    navigator.client.emit("mission:join", { id, seat });
    assert.equal((await resumed).radioReady, true);

    const lantern = atStep(navigator, "lantern");
    act(navigator, "tunnel", "solve", "RTO");
    const exchanged = await lantern;
    assert.equal(exchanged.role, "radio");
    assert.deepEqual(exchanged.adventure.visited, ["watch", route, "tunnel", "lighthouse"]);
    await passSignal(navigator, radio, "R");
    const relay = atStep(radio, "ignite");
    act(radio, "lantern", "solve", "R");
    await relay;
    const armed = waitFor(navigator.client, "mission:state", (state) => state.adventure.armed.partner);
    act(radio, "ignite", "arm");
    assert.equal((await armed).phase, "active");
    const finished = atStep(radio, "rescued");
    act(radio, "ignite", "arm");
    act(navigator, "ignite", "arm");
    assert.equal((await finished).phase, "finished");
    const restart = atStep(radio, "tune");
    radio.client.emit("mission:restart");
    assert.equal((await restart).adventure.run, run + 1);
    act(radio, "tune", "tune", 7);
    const nextMeter = waitFor(radio.client, "mission:state", (state) => state.adventure?.meter?.position === 3);
    act(radio, "tune", "tune", 3, run + 1);
    assert.equal((await nextMeter).adventure.records.length, 0);
  });
}

test("guided missions use slower Morse and give a free hint and first mistake", async (t) => {
  const { connect } = await setup(t, { pickMissionRoute: () => ["A2", "B4", "D4", "E2", "F5"] });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const room = once(alice.client, "mission:joined");
  alice.client.emit("mission:create", { name: "ALICE" });
  const active = waitFor(bob.client, "mission:state", (state) => state.phase === "active");
  bob.client.emit("mission:join", { id: (await room).id, name: "BOB" });
  assert.equal((await active).wpm, 10);
  const hint = waitFor(bob.client, "mission:state", (state) => Boolean(state.hint));
  bob.client.emit("mission:hint");
  assert.equal((await hint).penalty, 0);
  const ready = waitFor(bob.client, "mission:state", (state) => state.radioReady);
  const transcription = waitFor(bob.client, "mission:decoded", (message) => message === "A2");
  transmitMission(alice, "A2", 120);
  await Promise.all([ready, transcription]);
  const first = waitFor(bob.client, "mission:state", (state) => state.errors === 1);
  bob.client.emit("mission:guess", "A1");
  assert.equal((await first).penalty, 0);
  const second = waitFor(bob.client, "mission:state", (state) => state.errors === 2);
  bob.client.emit("mission:guess", "A3");
  assert.equal((await second).penalty, 5);
});

test("station calls are private and transmitting releases an advisory queue position", async (t) => {
  const { connect } = await setup(t);
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const carol = await connect("CAROL");
  const supported = waitFor(alice.client, "station:list", (stations) => stations.filter(({ radio }) => radio).length === 2);
  alice.client.emit("radio:available");
  bob.client.emit("radio:available");
  await supported;
  const observed = [];
  carol.client.on("radio:incoming", (call) => observed.push(call));
  const called = once(bob.client, "radio:incoming");
  alice.client.emit("radio:call", bob.joined.id);
  const { id, callsign } = await called;
  assert.equal(callsign, "ALICE");
  carol.client.emit("radio:respond", { id, ready: true });
  const accepted = waitFor(alice.client, "radio:call-result", (call) => call.status === "ready");
  bob.client.emit("radio:respond", { id, ready: true });
  assert.equal((await accepted).callsign, "BOB");
  assert.deepEqual(observed, []);

  const queued = waitFor(bob.client, "radio:queue", (entries) => entries.length === 1);
  alice.client.emit("radio:queue-set", true);
  assert.equal((await queued)[0].id, alice.joined.id);
  const next = waitFor(bob.client, "radio:queue", (entries) => entries.length === 2);
  bob.client.emit("radio:queue-set", true);
  assert.deepEqual((await next).map(({ callsign }) => callsign), ["ALICE", "BOB"]);
  const removed = waitFor(bob.client, "radio:queue", (entries) => entries.length === 1);
  key(alice, 1);
  assert.equal((await removed)[0].id, bob.joined.id);
  key(alice, 0, 100);
});

test("a deferred message reaches its owner after reconnecting and survives file-backed storage", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "morse-mail-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mailboxFile = join(dir, "mail.json");
  const { connect } = await setup(t, { mailboxFile });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const owner = once(bob.client, "mail:address");
  bob.client.emit("mail:open", null);
  const { address, secret, persistent } = await owner;
  assert.equal(persistent, true);
  assert.notEqual(secret, address);
  bob.client.disconnect();
  const accepted = once(alice.client, "mail:sent");
  const recording = { wpm: 12, timing: [[0, 100], [300, 300]] };
  const requestId = "cabcdef0-2345-6789-abcd-ef0123456789";
  alice.client.emit("mail:send", { address, recording, requestId });
  const sent = await accepted;
  const retried = once(alice.client, "mail:sent");
  alice.client.emit("mail:send", { address, recording, requestId });
  assert.equal((await retried).id, sent.id);

  const restarted = await setup(t, { mailboxFile });
  const other = await restarted.connect("OTHER");
  const none = once(other.client, "mail:messages");
  other.client.emit("mail:open", null);
  assert.deepEqual(await none, []);
  const reopened = await restarted.connect("BOB");
  const inbox = once(reopened.client, "mail:messages");
  reopened.client.emit("mail:open", secret);
  const messages = await inbox;
  assert.equal(messages.length, 1);
  const [message] = messages;
  assert.equal(message.id, sent.id);
  assert.equal(message.from, "ALICE");
  assert.deepEqual(message.recording, recording);
  const deleted = once(reopened.client, "mail:messages");
  reopened.client.emit("mail:delete", message.id);
  assert.deepEqual(await deleted, []);
});

test("race has a shared countdown, private simultaneous attempts and one winner", async (t) => {
  const { connect } = await setup(t, { raceCountdownMs: 120, pickRacePrompt: () => "E" });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const listener = await connect("LISTENER");
  await enterRace(alice, 1);
  const solo = waitFor(alice.client, "protocol:error", (error) => error.code === "RACE_NEEDS_PLAYERS");
  alice.client.emit("race:start", { level: "letter" });
  await solo;
  await enterRace(bob, 2);

  const count = waitFor(alice.client, "race:state", (race) => race.phase === "countdown");
  const active = Promise.all([alice, bob].map(({ client }) => waitFor(client, "race:state", (race) => race.phase === "active")));
  alice.client.emit("race:start", { level: "letter" });
  assert.equal((await count).target, null);
  raceKey(alice, 1);
  raceKey(alice, 0, 100);
  for (const race of await active) assert.equal(race.target, "E");

  const received = [];
  listener.client.on("race:progress", (event) => received.push(event));
  listener.client.on("race:pulse", (event) => received.push(event));
  listener.client.on("signal:state", (event) => received.push(event));
  const alicePulses = [];
  const bobPulses = [];
  alice.client.on("race:pulse", (pulse) => alicePulses.push(pulse));
  bob.client.on("race:pulse", (pulse) => bobPulses.push(pulse));
  const finished = Promise.all([alice, bob, listener].map(({ client }) => waitFor(client, "race:state", (race) => race.phase === "finished")));
  const wrong = waitFor(bob.client, "race:progress", (progress) => progress.decoded === "T");
  raceKey(bob, 1);
  raceKey(alice, 1, 100);
  raceKey(bob, 0, 300);
  raceKey(alice, 0, 100);
  await wrong;
  for (const race of await finished) {
    assert.equal(race.result.stationId, alice.joined.id);
    assert.equal(race.result.reason, "winner");
    assert.equal(race.players.find((player) => player.id === alice.joined.id).wins, 1);
  }
  assert.deepEqual(received, []);
  assert.deepEqual(alicePulses, [{ mark: ".", duration: 100, gapBefore: null }]);
  assert.deepEqual(bobPulses, [{ mark: "-", duration: 300, gapBefore: null }]);

  const leave = waitFor(alice.client, "race:state", (race) => race.players.length === 1);
  alice.client.emit("race:leave");
  await leave;
  const radio = waitFor(listener.client, "signal:state", (event) => event.state === 1);
  key(alice, 1, 100);
  assert.equal((await radio).stationId, alice.joined.id);
  key(alice, 0, 100);
});

test("race compares whole phrases, rejects incorrect spacing and allows a retry", async (t) => {
  const choose = (prompts) => prompts[0];
  const { connect } = await setup(t, { raceCountdownMs: 10, maxEventsPerSecond: 1000, pickRacePrompt: choose });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  await enterRace(alice, 1);
  await enterRace(bob, 2);
  const active = waitFor(alice.client, "race:state", (race) => race.phase === "active");
  alice.client.emit("race:start", { level: "phrase" });
  const { target } = await active;
  assert.match(target, / /);

  const wrongText = target.replaceAll(" ", "");
  const wrong = waitFor(alice.client, "race:progress", (progress) => progress.decoded === wrongText);
  sendRaceText(alice, wrongText);
  await wrong;
  const reset = waitFor(alice.client, "race:progress", (progress) => progress.decoded === "");
  alice.client.emit("race:reset");
  await reset;
  const finish = waitFor(bob.client, "race:state", (race) => race.phase === "finished");
  const pulses = [];
  alice.client.on("race:pulse", (pulse) => pulses.push(pulse));
  sendRaceText(alice, target);
  assert.equal((await finish).result.stationId, alice.joined.id);
  assert.deepEqual(new Set(pulses.map((pulse) => pulse.gapBefore?.kind).filter(Boolean)), new Set(["signal", "letter", "word"]));
});

test("a series advances from letter to word to phrase, shares scores, and keeps feedback private", async (t) => {
  const { connect } = await setup(t, {
    raceCountdownMs: 20, maxEventsPerSecond: 1000,
    pickRacePrompt: (prompts) => ["T", "ET", "LE JOUR SE LEVE"].find((prompt) => prompts.includes(prompt))
  });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const observer = await connect("OBSERVER");
  await enterRace(alice, 1);
  await enterRace(bob, 2);
  const observed = [];
  observer.client.on("race:review", (review) => observed.push(review));
  const request = { mode: "series", level: "letter" };
  for (const [index, target] of ["T", "ET", "LE JOUR SE LEVE"].entries()) {
    const active = waitFor(alice.client, "race:state", (race) => race.phase === "active");
    alice.client.emit("race:start", request);
    const race = await active;
    assert.equal(race.series.round, index + 1);
    assert.equal(race.target, target);
    if (index === 0) sendRaceText(bob, "E");
    const bobReview = once(bob.client, "race:review");
    const aliceReview = once(alice.client, "race:review");
    const finished = waitFor(observer.client, "race:state", (event) => event.phase === "finished");
    sendRaceText(alice, target);
    const result = await finished;
    assert.equal(result.result.stationId, alice.joined.id);
    assert.equal(result.players.find(({ id }) => id === alice.joined.id).wins, index + 1);
    assert.equal(result.series.status, index === 2 ? "won" : "playing");
    assert.equal((await aliceReview).difference, null);
    const review = await bobReview;
    if (index === 0) {
      assert.equal(review.decoded, "E");
      assert.deepEqual(review.difference.timing, { expected: "-", received: ".", duration: 100, threshold: 200 });
      const late = waitFor(observer.client, "protocol:error", (error) => error.code === "RACE_IN_PROGRESS");
      observer.client.emit("race:join");
      await late;
    }
  }
  assert.deepEqual(observed, []);
  const newSeries = waitFor(alice.client, "race:state", (race) => race.phase === "countdown");
  bob.client.emit("race:start", request);
  const reset = await newSeries;
  assert.equal(reset.series.round, 1);
  assert.deepEqual(reset.players.map(({ wins }) => wins), [0, 0]);
  const abandoned = waitFor(alice.client, "race:state", (race) => race.series?.status === "abandoned");
  bob.client.emit("race:leave");
  assert.equal((await abandoned).result.reason, "players_left");
});

test("private invitation tokens join the channel without disclosing the code or advertising the token", async (t) => {
  const { connect } = await setup(t);
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const created = waitFor(alice.client, "channel:status", (status) => status.joined && status.channelId !== "general");
  const advertised = waitFor(bob.client, "channel:list", (channels) => channels.some(({ name }) => name === "Invitation"));
  alice.client.emit("channel:create", { name: "Invitation", private: true, code: "my-code" });
  const { channelId, invite } = await created;
  const publicInfo = (await advertised).find(({ id }) => id === channelId);
  assert.equal(publicInfo.private, true);
  assert(!Object.hasOwn(publicInfo, "invite"));
  assert.match(invite, /^[0-9a-f-]{36}$/);
  const rejected = waitFor(bob.client, "protocol:error", (error) => error.code === "ACCESS_DENIED");
  bob.client.emit("channel:join", { channelId, invite: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa" });
  await rejected;
  const presence = waitFor(alice.client, "channel:status", (status) => status.channelId === channelId);
  const accepted = waitFor(bob.client, "channel:status", (status) => status.joined && status.channelId === channelId);
  bob.client.emit("channel:join", { channelId, invite });
  assert.equal((await accepted).invite, invite);
  assert(!Object.hasOwn(await presence, "invite"));
});

test("the listening duel delivers the same signal to players and accepts only timed, correct answers", async (t) => {
  const { connect } = await setup(t, { raceCountdownMs: 20, pickRacePrompt: () => "E" });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const listener = await connect("LISTENER");
  await enterRace(alice, 1);
  await enterRace(bob, 2);
  const observed = [];
  listener.client.on("race:listen", (signal) => observed.push(signal));
  const active = waitFor(listener.client, "race:state", (race) => race.phase === "active");
  const signalA = once(alice.client, "race:listen");
  const signalB = once(bob.client, "race:listen");
  alice.client.emit("race:start", { mode: "listen", level: "letter" });
  assert.equal((await active).target, null);
  const signal = await signalA;
  assert.deepEqual(signal, await signalB);
  assert.equal(signal.pulses.length, 1);
  const early = once(alice.client, "race:answer-result");
  alice.client.emit("race:answer", { text: "E" });
  assert.match((await early).message, /Attendez/);
  await new Promise((resolve) => setTimeout(resolve, signal.durationMs + 30));
  listener.client.emit("race:answer", { text: "E" });
  const wrong = once(bob.client, "race:answer-result");
  bob.client.emit("race:answer", { text: "T" });
  assert.match((await wrong).message, /incorrecte/);
  const review = once(bob.client, "race:review");
  const finished = waitFor(listener.client, "race:state", (race) => race.phase === "finished");
  alice.client.emit("race:answer", { text: " é " });
  const result = await finished;
  assert.equal(result.target, "E");
  assert.equal(result.result.stationId, alice.joined.id);
  assert.equal((await review).difference.expected, "E");
  assert.deepEqual(observed, []);
});

test("the relay requires two players, gates each leg, and records one combined finish", async (t) => {
  const { connect } = await setup(t, {
    raceCountdownMs: 20, maxEventsPerSecond: 1000, pickRacePrompt: () => "JE VOIS LE PHARE"
  });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const carol = await connect("CAROL");
  await enterRace(alice, 1);
  await enterRace(bob, 2);
  await enterRace(carol, 3);
  const request = { mode: "relay", level: "letter" };
  const wrongTeam = waitFor(alice.client, "protocol:error", (error) => error.code === "RACE_RELAY_PLAYERS");
  alice.client.emit("race:start", request);
  await wrongTeam;
  const paired = waitFor(alice.client, "race:state", (race) => race.players.length === 2);
  carol.client.emit("race:leave");
  await paired;
  const started = waitFor(bob.client, "race:state", (race) => race.phase === "active");
  bob.client.emit("race:start", request);
  const firstLeg = await started;
  assert.equal(firstLeg.target, "JE VOIS");
  assert.equal(firstLeg.relay.runnerId, alice.joined.id);
  const earlyPulses = [];
  const observeEarly = (pulse) => earlyPulses.push(pulse);
  bob.client.on("race:pulse", observeEarly);
  sendRaceText(bob, "LE PHARE");
  const handoff = waitFor(bob.client, "race:state", (race) => race.relay?.index === 1);
  sendRaceText(alice, firstLeg.target);
  const secondLeg = await handoff;
  assert.deepEqual(earlyPulses, []);
  bob.client.off("race:pulse", observeEarly);
  assert.equal(secondLeg.target, "LE PHARE");
  assert.equal(secondLeg.relay.runnerId, bob.joined.id);
  const done = waitFor(alice.client, "race:state", (race) => race.phase === "finished");
  const aliceReview = once(alice.client, "race:review");
  const bobReview = once(bob.client, "race:review");
  sendRaceText(bob, secondLeg.target);
  const result = await done;
  assert.equal(result.target, "JE VOIS LE PHARE");
  assert.equal(result.result.reason, "relay_complete");
  assert.equal(result.result.callsign, "ALICE · BOB");
  assert(result.result.elapsedMs > 0);
  assert.deepEqual(result.players.map(({ wins }) => wins), [0, 0]);
  assert.equal((await aliceReview).decoded, firstLeg.target);
  assert.equal((await bobReview).decoded, secondLeg.target);
});

test("race events stay in their channel and a departure ends the countdown", async (t) => {
  const { connect } = await setup(t, { raceCountdownMs: 1000 });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  const outsider = await connect("OUTSIDER");
  const created = waitFor(alice.client, "channel:status", (event) => event.joined && event.channelId !== "general");
  alice.client.emit("channel:create", { name: "Course", private: true, code: "morse-73" });
  const { channelId } = await created;
  const moved = waitFor(bob.client, "channel:status", (event) => event.joined && event.channelId === channelId);
  bob.client.emit("channel:join", { channelId, code: "morse-73" });
  await moved;
  const leaked = [];
  outsider.client.on("race:state", (race) => leaked.push(race));
  await enterRace(alice, 1);
  await enterRace(bob, 2);
  const countdown = waitFor(alice.client, "race:state", (race) => race.phase === "countdown");
  alice.client.emit("race:start", { level: "short" });
  await countdown;
  const cancelled = waitFor(alice.client, "race:state", (race) => race.phase === "finished");
  bob.client.disconnect();
  const race = await cancelled;
  assert.equal(race.result.reason, "players_left");
  assert.equal(race.target, null);
  assert.deepEqual(leaked, []);
});

test("race expires and supports a rematch with a different prompt", async (t) => {
  const { connect } = await setup(t, { raceCountdownMs: 10, raceRoundMs: 80, pickRacePrompt: (prompts) => prompts[0] });
  const alice = await connect("ALICE");
  const bob = await connect("BOB");
  await enterRace(alice, 1);
  await enterRace(bob, 2);
  const expired = waitFor(bob.client, "race:state", (race) => race.phase === "finished");
  bob.client.emit("race:start", { level: "medium" });
  const first = await expired;
  assert.equal(first.result.reason, "timeout");
  const active = waitFor(alice.client, "race:state", (race) => race.phase === "active");
  alice.client.emit("race:start", { level: "medium" });
  assert.notEqual((await active).target, first.target);
});

test("two clients exchange KEY state and server-decoded E", async (t) => {
  const { connect } = await setup(t);
  const sender = await connect("F4AAA");
  const receiver = await connect("F4BBB");
  const down = waitFor(receiver.client, "signal:state", (event) => event.state === 1);
  const ended = waitFor(receiver.client, "transmission:end");
  key(sender, 1);
  await down;
  await new Promise((resolve) => setTimeout(resolve, 55));
  key(sender, 0, 55);
  const result = await ended;
  assert.equal(result.decoded, "E");
  assert.equal(result.callsign, "F4AAA");
});

test("receiver gets server-classified silences before each pulse", async (t) => {
  const { connect } = await setup(t);
  const sender = await connect("SENDER");
  const receiver = await connect("LISTENER");
  const pulses = [];
  receiver.client.on("signal:pulse", (pulse) => pulses.push(pulse));
  const ended = waitFor(receiver.client, "transmission:end");

  key(sender, 1);
  key(sender, 0, 100);
  key(sender, 1, 100);
  key(sender, 0, 300);
  key(sender, 1, 300);
  key(sender, 0, 100);
  key(sender, 1, 700);
  key(sender, 0, 300);

  assert.equal((await ended).decoded, "AE T");
  assert.deepEqual(pulses.map(({ mark, gapBefore }) => [mark, gapBefore]), [
    [".", null],
    ["-", { kind: "signal", duration: 100 }],
    [".", { kind: "letter", duration: 300 }],
    ["-", { kind: "word", duration: 700 }]
  ]);
});

test("rooms isolate two channels", async (t) => {
  const { connect } = await setup(t);
  const a = await connect("ALPHA");
  const b = await connect("BRAVO");
  const c = await connect("CHARLIE");
  const created = waitFor(a.client, "channel:status", (event) => event.joined && event.channelId !== "general");
  a.client.emit("channel:create", { name: "Prive test", private: true, code: "code-123" });
  const status = await created;
  const bJoined = waitFor(b.client, "channel:status", (event) => event.joined && event.channelId === status.channelId);
  b.client.emit("channel:join", { channelId: status.channelId, code: "code-123" });
  await bJoined;
  let leaked = false;
  c.client.once("signal:state", () => { leaked = true; });
  const received = waitFor(b.client, "signal:state", (event) => event.state === 1);
  key(a, 1);
  await received;
  key(a, 0, 50);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(leaked, false);
});

test("half-duplex atomically rejects a competing sender", async (t) => {
  const { connect } = await setup(t);
  const a = await connect("ALPHA");
  const b = await connect("BRAVO");
  const error = waitFor(b.client, "protocol:error", (event) => event.code === "CHANNEL_BUSY");
  key(a, 1);
  key(b, 1);
  assert.equal((await error).code, "CHANNEL_BUSY");
  key(a, 0, 60);
});

test("rejects text injection, duplicates and incoherent timestamps", async (t) => {
  const { connect } = await setup(t);
  const station = await connect("TESTER");
  const injected = waitFor(station.client, "protocol:error", (event) => event.code === "UNEXPECTED_PROPERTY");
  key(station, 1, 0, { text: "SOS" });
  assert.equal((await injected).code, "UNEXPECTED_PROPERTY");

  // The rejected payload did not consume a sequence number server-side.
  station.sequence = 0;
  const duplicate = waitFor(station.client, "protocol:error", (event) => event.code === "DUPLICATE_EVENT");
  key(station, 1);
  station.client.emit("key:state", { state: 1, timestamp: station.clock, sequence: station.sequence, sessionId: station.session.sessionId });
  assert.equal((await duplicate).code, "DUPLICATE_EVENT");
});

test("rejects missing events and non-monotonic timestamps", async (t) => {
  const { connect } = await setup(t);
  const missingStation = await connect("MISSING");
  const missing = waitFor(missingStation.client, "protocol:error", (event) => event.code === "SEQUENCE_GAP");
  missingStation.client.emit("key:state", { state: 1, timestamp: 1000, sequence: 2, sessionId: missingStation.session.sessionId });
  assert.equal((await missing).code, "SEQUENCE_GAP");

  const clockStation = await connect("CLOCK");
  key(clockStation, 1);
  const timestampError = waitFor(clockStation.client, "protocol:error", (event) => event.code === "INVALID_TIMESTAMP");
  clockStation.client.emit("key:state", { state: 0, timestamp: clockStation.clock - 1, sequence: ++clockStation.sequence, sessionId: clockStation.session.sessionId });
  assert.equal((await timestampError).code, "INVALID_TIMESTAMP");
});

test("client timestamps preserve SOS despite simulated reception jitter", async (t) => {
  const { connect } = await setup(t);
  const sender = await connect("JITTER");
  const receiver = await connect("LISTENER");
  sender.client.emit("station:settings", { wpm: 20 });
  const ended = waitFor(receiver.client, "transmission:end", (event) => event.callsign === "JITTER", 4000);
  const marks = [".", ".", ".", "-", "-", "-", ".", ".", "."];
  for (const [index, mark] of marks.entries()) {
    if (index) sender.clock += index === 3 || index === 6 ? 180 : 60;
    key(sender, 1);
    await new Promise((resolve) => setTimeout(resolve, index % 2 ? 11 : 27));
    key(sender, 0, mark === "." ? 60 : 180);
    await new Promise((resolve) => setTimeout(resolve, index % 3 ? 9 : 23));
  }
  assert.equal((await ended).decoded, "SOS");
});

test("disconnect during press releases channel and reconnect starts a new session", async (t) => {
  const { connect } = await setup(t);
  const a = await connect("DROP1");
  const b = await connect("DROP2");
  const end = waitFor(b.client, "transmission:end", (event) => event.reason === "disconnect");
  key(a, 1);
  await waitFor(b.client, "signal:state", (event) => event.state === 1);
  const oldSession = a.session.sessionId;
  a.client.disconnect();
  await end;
  const reconnected = await connect("DROP1");
  assert.notEqual(reconnected.session.sessionId, oldSession);
  const received = waitFor(b.client, "signal:state", (event) => event.state === 1);
  key(reconnected, 1);
  await received;
  key(reconnected, 0, 55);
});

test("hard transmission duration releases a stuck channel", async (t) => {
  const { connect } = await setup(t, { maxTransmissionMs: 80 });
  const a = await connect("LONGTX");
  const b = await connect("WAITING");
  const end = waitFor(b.client, "transmission:end", (event) => event.reason === "max_duration");
  key(a, 1);
  assert.equal((await end).reason, "max_duration");
  const accepted = waitFor(b.client, "transmission:start", (event) => event.stationId === b.joined.id);
  // The forced end released the atomic channel lock for the waiting station.
  key(b, 1);
  await accepted;
});
