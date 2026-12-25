import { test } from "node:test";
import assert from "node:assert/strict";
import { intersectClock, upperLatency } from "../scripts/clock-bounds.js";

test("clock calibration bounds asymmetric network delay without assuming clock sync", () => {
  const initial = { lower: -Infinity, upper: Infinity, samples: 0 };
  // Server is 500ms ahead; its response is generated after 8ms of a 20ms trip.
  const first = intersectClock(initial, 1000, 1020, 1508);
  assert(first.lower <= 500 && first.upper >= 500);
  const second = intersectClock(first, 2000, 2010, 2503);
  assert(second.lower <= 500 && second.upper >= 500);
  assert.equal(second.samples, 2);
  // Server broadcast 3000ms corresponds to client 2500ms, arriving 12ms later.
  assert(upperLatency(2512, 3000, second) >= 12);
});
test("invalid or inconsistent clock samples are inconclusive instead of passing", () => {
  assert.throws(() => intersectClock({ lower: 499, upper: 501, samples: 1 }, 1000, 1010, 5000), /disagree/);
  assert.throws(() => intersectClock({ lower: 0, upper: 1, samples: 0 }, 10, 9, 10), /Invalid/);
});
