import { test } from "node:test";
import assert from "node:assert/strict";
import { bucketFor, pointsFor } from "../src/server/engine.js";
import { RollingLimiter } from "../src/server/limit.js";

test("bucket edges and adjacent awards", () => {
  assert.deepEqual([0, 5, 6, 10, 11, 99].map(bucketFor), [
    "0-5",
    "0-5",
    "6-10",
    "6-10",
    "11+",
    "11+",
  ]);
  assert.equal(pointsFor("0-5", "0-5"), 10);
  assert.equal(pointsFor("0-5", "6-10"), 3);
  assert.equal(pointsFor("0-5", "11+"), 0);
});
test("rolling rate limit releases a slot exactly at the time boundary", () => {
  let now = 0;
  const limit = new RollingLimiter(5, 10000, () => now);
  for (let i = 0; i < 5; i++) limit.reserve("fan");
  assert.throws(() => limit.reserve("fan"), /Too many/);
  now = 9999;
  assert.throws(() => limit.reserve("fan"), /Too many/);
  now = 10000;
  limit.reserve("fan");
});
