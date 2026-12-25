import { test } from "node:test";
import assert from "node:assert/strict";
import { scorecardDetails, type ScoringDelivery } from "../src/server/scorecard.js";

const fielders = ["Fielder", "Bowler A", "Bowler B", "Bowler C", "Bowler D", "Bowler E"];
const dot: ScoringDelivery = { seq: 1, over_number: 1, batter_id: "Opener", batter_runs: 0, extra_runs: 0, extra_type: null, legal: true, wicket: false };
test("bowling rotation, completed maidens, boundaries, extras and the new partnership", () => {
  const history = Array.from({ length: 6 }, (_, index) => ({ ...dot, seq: index + 1 }));
  assert.deepEqual(scorecardDetails(history, fielders).bowler, { name: "Bowler A", legalBalls: 6, maidens: 1, runs: 0, wickets: 0 });
  history.push(
    { ...dot, seq: 7, over_number: 2, extra_type: "wide", extra_runs: 1, legal: false },
    { ...dot, seq: 8, over_number: 2, batter_runs: 4, extra_type: "no-ball", extra_runs: 1, legal: false },
    { ...dot, seq: 9, over_number: 2, batter_runs: 6 },
    { ...dot, seq: 10, over_number: 2, wicket: true },
    { ...dot, seq: 11, over_number: 2, batter_id: "New batter", batter_runs: 2 },
  );
  const details = scorecardDetails(history, fielders);
  assert.deepEqual(details.boundaries.Opener, { fours: 1, sixes: 1 });
  assert.deepEqual(details.bowler, { name: "Bowler B", legalBalls: 3, maidens: 0, runs: 14, wickets: 1 });
  assert.deepEqual(details.partnership, { runs: 2, balls: 1 });
  assert.deepEqual(details.lastWicket, { name: "Opener", runs: 10, teamRuns: 12, wicket: 1, legalBalls: 8 });
});
test("partial scoreless overs are not maidens and byes are not charged to the bowler", () => {
  const history = [{ ...dot, extra_type: "bye", extra_runs: 2 }];
  const details = scorecardDetails(history, fielders);
  assert.equal(details.bowler.runs, 0);
  assert.equal(details.bowler.maidens, 0);
  assert.deepEqual(details.partnership, { runs: 2, balls: 1 });
  assert.equal(details.lastWicket, null);
  const empty = scorecardDetails([], fielders);
  assert.equal(empty.bowler.name, "Bowler A");
  assert.deepEqual(empty.partnership, { runs: 0, balls: 0 });
});
