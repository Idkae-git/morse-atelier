import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("the three offline training modes and persistence hooks remain present", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  for (const id of ["panel-listen", "panel-send", "panel-explore"]) assert.match(html, new RegExp(`id="${id}"`));
  for (const name of ["startPaddle", "finishPaddle", "decodePulses", "calculateFreeTimingPrecision", "startSidestone", "stopSidestone"]) {
    assert.match(html, new RegExp(`function ${name}\\(`));
  }
  assert.match(html, /morse-training-v1/);
  assert.match(html, /localStorage\.setItem\(STORAGE_KEY/);
  assert.match(html, /href="communication\.html"/);
});

test("the built-in French catalogue has distinct words for every selectable length", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const data = html.match(/<script type="text\/plain" id="atelier-word-list">([\s\S]+?)<\/script>/);
  assert.ok(data);
  const words = data[1].trim().split(/\s+/);
  assert.equal(new Set(words).size, words.length);
  assert(words.length >= 12000);
  assert(words.every((word) => /^[A-Z]{2,10}$/.test(word)));
  const lengths = Array.from({ length: 9 }, (_, index) => index + 2);
  assert.deepEqual([...new Set(words.map((word) => word.length))], lengths);
  for (const id of ["word-length", "send-word-length"]) {
    const select = html.match(new RegExp(`<select id="${id}"[^>]*>([\\s\\S]+?)<\\/select>`));
    const options = [...select[1].matchAll(/<option value="(\d+)"/g)].map(([, length]) => Number(length));
    assert.deepEqual(options, lengths);
  }
});
