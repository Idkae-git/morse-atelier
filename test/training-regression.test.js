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
