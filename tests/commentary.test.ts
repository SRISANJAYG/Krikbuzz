import assert from "node:assert/strict";
import { test } from "node:test";
import { AiService } from "../src/server/ai.js";
import type { CommentaryBall } from "../src/server/commentary.js";

const first: CommentaryBall = {
  seq: 41, batter: "A. Rao", batterRuns: 4, extraRuns: 0,
  extraType: null, wicket: false, score: { runs: 10, wickets: 1 },
};
const second: CommentaryBall = {
  ...first, seq: 42, batterRuns: 0, wicket: true, score: { runs: 10, wickets: 2 },
};

test("commentary maps reordered provider lines and rejects invented facts per delivery", async () => {
  const ai = new AiService(async (_prompt, input) => {
    assert.deepEqual(Object.keys(input as object), ["deliveries"]);
    return { lines: [
      { seq: second.seq, line: "A. Rao is dismissed, and the score is 10/2." },
      { seq: first.seq, line: "A. Rao hits 6 runs over midwicket." },
    ] };
  });
  const lines = await ai.commentary([first, second]);
  assert.deepEqual(lines.map(({ seq, source }) => [seq, source]), [[41, "fallback"], [42, "provider"]]);
  assert.match(lines[0].text, /4 runs/);
  assert.equal(ai.fallbackCount, 1);
});

test("missing, duplicate and unknown IDs fall back without assigning another ball's line", async () => {
  const line = { seq: first.seq, line: "A. Rao scores 4 runs." };
  for (const lines of [[line], [line, line], [line, { ...line, seq: 43 }]]) {
    const ai = new AiService(async () => ({ lines }));
    assert.deepEqual((await ai.commentary([first, second])).map((item) => item.source), ["fallback", "fallback"]);
  }
});
