import test from "node:test";
import assert from "node:assert/strict";
import { io as createClient } from "socket.io-client";
import { createMorseServer } from "../server/app.js";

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
