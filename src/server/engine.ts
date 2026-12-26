import { randomUUID, randomInt } from "node:crypto";
import { preparedQuery } from "./db.js";
import type { ScoringDelivery } from "./scorecard.js";
import type { Batter } from "../shared/types.js";
import type { PoolClient } from "pg";
import { z } from "zod";
import { HttpError } from "./errors.js";
import {
  transaction,
  matchState,
  leaderboard,
  type InningsRow,
  type MatchRow,
} from "./store.js";
import type { BallEvent, Bucket, SocketEvent } from "../shared/types.js";
import { enqueueEvent } from "./events.js";

export type Publish = (match: string, event: SocketEvent) => void;
export const outcomeSchema = z
  .object({
    batterRuns: z.number().int().min(0).max(6),
    extraType: z.enum(["wide", "no-ball"]).nullable(),
    wicket: z.boolean(),
  })
  .refine(
    (ball) =>
      !(ball.extraType && ball.wicket) &&
      !(ball.extraType === "wide" && ball.batterRuns),
    "Unsupported delivery combination",
  );
export type Outcome = z.infer<typeof outcomeSchema>;
export function randomOutcome(): Outcome {
  const roll = randomInt(100);
  if (roll < 5) return { batterRuns: 0, extraType: "wide", wicket: false };
  if (roll < 8)
    return {
      batterRuns: randomInt(2) * 4,
      extraType: "no-ball",
      wicket: false,
    };
  if (roll < 13) return { batterRuns: 0, extraType: null, wicket: true };
  return {
    batterRuns: [0, 0, 1, 1, 1, 2, 2, 3, 4, 4, 6][randomInt(11)],
    extraType: null,
    wicket: false,
  };
}
export const bucketFor = (runs: number): Bucket =>
  runs <= 5 ? "0-5" : runs <= 10 ? "6-10" : "11+";
export function pointsFor(pick: Bucket, actual: Bucket) {
  const buckets = ["0-5", "6-10", "11+"];
  const distance = Math.abs(buckets.indexOf(pick) - buckets.indexOf(actual));
  return [10, 3, 0][distance];
}
async function createInnings(
  client: PoolClient,
  match: MatchRow,
  id: number,
  fixture: number,
  team: number,
) {
  const batters = match.rosters[team].map((name) => ({
    name,
    runs: 0,
    balls: 0,
  }));
  await preparedQuery(client,
    `INSERT INTO innings (match_id,id,fixture,batting_team,batters) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [match.id, id, fixture, team, JSON.stringify(batters)],
  );
  await preparedQuery(client,
    `INSERT INTO prediction_targets VALUES ($1,$2,1,'open') ON CONFLICT DO NOTHING`,
    [match.id, id],
  );
}
async function settle(
  client: PoolClient,
  id: string,
  innings: number,
  over: number,
) {
  const total = (
    await preparedQuery(client,
      "SELECT SUM(batter_runs+extra_runs)::integer AS runs FROM deliveries WHERE match_id=$1 AND innings=$2 AND over_number=$3",
      [id, innings, over],
    )
  ).rows[0].runs;
  const picks = (
    await preparedQuery(client,
      "SELECT id,bucket FROM predictions WHERE match_id=$1 AND innings=$2 AND over_number=$3",
      [id, innings, over],
    )
  ).rows;
  for (const pick of picks) {
    await preparedQuery(client,
      "INSERT INTO prediction_results VALUES ($1,'settled',$2) ON CONFLICT DO NOTHING",
      [pick.id, pointsFor(pick.bucket, bucketFor(total))],
    );
  }
  await preparedQuery(client,
    "UPDATE prediction_targets SET status='settled' WHERE match_id=$1 AND innings=$2 AND over_number=$3",
    [id, innings, over],
  );
}
const queues = new Map<string, Promise<unknown>>();
const metadata = new Map<string, { refreshedAt: number; title: string; teams: string[]; rosters: string[][] }>();
const frames = new Map<string, { seq: number; innings: number; batters: Batter[]; deliveries: ScoringDelivery[] }>();
export function recordDelivery(
  id: string,
  outcome: Outcome,
  publish: Publish,
): Promise<BallEvent> {
  const previous = queues.get(id) || Promise.resolve();
  const pending = previous
    .catch(() => {})
    .then(() => commitDelivery(id, outcome, publish));
  queues.set(id, pending);
  void pending
    .finally(() => {
      if (queues.get(id) === pending) queues.delete(id);
    })
    .catch(() => {});
  return pending;
}
async function commitDelivery(
  id: string,
  outcome: Outcome,
  publish: Publish,
): Promise<BallEvent> {
  outcomeSchema.parse(outcome);
  const result = await transaction(async (client) => {
    const cached = metadata.get(id);
    const freshMetadata = cached && Date.now() - cached.refreshedAt < 60000 ? cached : undefined;
    const selected = (
      await preparedQuery<MatchRow>(client,
        freshMetadata ? "SELECT id,fixture,current_innings,last_seq FROM matches WHERE id=$1 FOR UPDATE" : "SELECT * FROM matches WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!selected) throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
    const match: MatchRow = freshMetadata ? { ...freshMetadata, ...selected } : selected;
    if (!freshMetadata) metadata.set(id, { refreshedAt: Date.now(), title: match.title, teams: match.teams, rosters: match.rosters });
    const previousFrame = frames.get(id);
    // Only reuse derived facts when the locked database sequence still matches.
    // Another writer or a restart forces a fresh database read.
    const frame = previousFrame?.seq === match.last_seq && previousFrame.innings === match.current_innings ? previousFrame : undefined;
    let innings = (
      await preparedQuery<InningsRow>(client,
        frame ? "SELECT id,fixture,batting_team,status,runs,wickets,legal_balls,striker,non_striker,next_batter,result FROM innings WHERE match_id=$1 AND id=$2" : "SELECT * FROM innings WHERE match_id=$1 AND id=$2",
        [id, match.current_innings],
      )
    ).rows[0];
    if (frame) innings.batters = structuredClone(frame.batters);
    if (innings.status === "completed") {
      match.current_innings++;
      if (innings.batting_team === 1) match.fixture++;
      await createInnings(
        client,
        match,
        match.current_innings,
        match.fixture,
        1 - innings.batting_team,
      );
      innings = (
        await preparedQuery<InningsRow>(client,
          "SELECT * FROM innings WHERE match_id=$1 AND id=$2",
          [id, match.current_innings],
        )
      ).rows[0];
    }
    // Open the next fixture while this one is still in play. Opening it
    // during the first innings gives fans time even after a one-ball chase.
    if (innings.status === "pending" || match.last_seq === 0) {
      if (innings.batting_team === 0)
        await createInnings(client, match, innings.id + 1, match.fixture, 1);
      await createInnings(
        client, match, innings.id + 2 - innings.batting_team, match.fixture + 1, 0,
      );
    }
    const over = Math.floor(innings.legal_balls / 6) + 1;
    await preparedQuery(client,
      "UPDATE prediction_targets SET status='locked' WHERE match_id=$1 AND innings=$2 AND over_number=$3 AND status='open'",
      [id, innings.id, over],
    );
    if (over < 4)
      await preparedQuery(client,
        "INSERT INTO prediction_targets VALUES ($1,$2,$3,'open') ON CONFLICT DO NOTHING",
        [id, innings.id, over + 1],
      );
    const facedBatterIndex = innings.striker;
    const batter = innings.batters[facedBatterIndex];
    const name = batter.name;
    const legal = outcome.extraType === null;
    const extraRuns = legal ? 0 : 1;
    batter.runs += outcome.batterRuns;
    if (legal) batter.balls++;
    innings.runs += outcome.batterRuns + extraRuns;
    innings.legal_balls += Number(legal);
    innings.wickets += Number(outcome.wicket);
    if (outcome.wicket && innings.next_batter < innings.batters.length)
      innings.striker = innings.next_batter++;
    if (outcome.batterRuns % 2)
      [innings.striker, innings.non_striker] = [
        innings.non_striker,
        innings.striker,
      ];
    const completedOver = legal && innings.legal_balls % 6 === 0;
    if (completedOver)
      [innings.striker, innings.non_striker] = [
        innings.non_striker,
        innings.striker,
      ];
    const first = (
      await preparedQuery(client,
        "SELECT runs FROM innings WHERE match_id=$1 AND fixture=$2 ORDER BY id LIMIT 1",
        [id, match.fixture],
      )
    ).rows[0];
    const wonChase = innings.batting_team === 1 && innings.runs > first.runs;
    const completed =
      innings.legal_balls >= 24 || innings.wickets >= 10 || wonChase;
    innings.status = completed ? "completed" : "active";
    if (completed) {
      if (innings.batting_team === 0)
        innings.result = `${match.teams[1]} need ${innings.runs + 1} to win`;
      else if (wonChase)
        innings.result = `${match.teams[1]} win by ${10 - innings.wickets} wickets`;
      else if (innings.runs === first.runs) innings.result = "Match tied";
      else
        innings.result = `${match.teams[0]} win by ${first.runs - innings.runs} runs`;
    }
    await preparedQuery(client,
      `UPDATE innings SET runs=$3,wickets=$4,legal_balls=$5,striker=$6,non_striker=$7,next_batter=$8,batters=jsonb_set(batters,ARRAY[$12::text],$9::jsonb),status=$10,result=$11 WHERE match_id=$1 AND id=$2`,
      [
        id,
        innings.id,
        innings.runs,
        innings.wickets,
        innings.legal_balls,
        innings.striker,
        innings.non_striker,
        innings.next_batter,
        JSON.stringify(batter),
        innings.status,
        innings.result,
        facedBatterIndex,
      ],
    );
    match.last_seq++;
    await preparedQuery(client,
      "UPDATE matches SET fixture=$2,current_innings=$3,runs=$4,wickets=$5,legal_balls=$6,last_seq=$7 WHERE id=$1",
      [
        id,
        match.fixture,
        innings.id,
        innings.runs,
        innings.wickets,
        innings.legal_balls,
        match.last_seq,
      ],
    );
    // The snapshot is refreshed after settlement below, within this transaction.
    await preparedQuery(client,
      `INSERT INTO deliveries (match_id,seq,innings,over_number,batter_id,batter_runs,extra_runs,extra_type,legal,wicket,snapshot) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'{}')`,
      [
        id,
        match.last_seq,
        innings.id,
        over,
        name,
        outcome.batterRuns,
        extraRuns,
        outcome.extraType,
        legal,
        outcome.wicket,
      ],
    );
    if (completedOver) await settle(client, id, innings.id, over);
    if (completed) {
      await preparedQuery(client,
        `INSERT INTO prediction_results SELECT p.id,'void',0 FROM predictions p JOIN prediction_targets t USING (match_id,innings,over_number)
        WHERE p.match_id=$1 AND p.innings=$2 AND t.status IN ('open','locked') ON CONFLICT DO NOTHING`,
        [id, innings.id],
      );
      await preparedQuery(client,
        "UPDATE prediction_targets SET status='void' WHERE match_id=$1 AND innings=$2 AND status IN ('open','locked')",
        [id, innings.id],
      );
    }
    const scoreContext: { match: MatchRow; innings: InningsRow; firstRuns: number; deliveries?: ScoringDelivery[] } = { match, innings, firstRuns: first.runs };
    if (frame?.innings === innings.id) scoreContext.deliveries = [...frame.deliveries, {
      seq: match.last_seq, over_number: over, batter_id: name,
      batter_runs: outcome.batterRuns, extra_runs: extraRuns,
      extra_type: outcome.extraType, legal, wicket: outcome.wicket,
    }];
    const score = await matchState(id, client, scoreContext);
    await preparedQuery(client,
      "UPDATE deliveries SET snapshot=$3 WHERE match_id=$1 AND seq=$2",
      [id, match.last_seq, JSON.stringify(score)],
    );
    const ball: BallEvent = {
      type: "ball",
      seq: match.last_seq,
      innings: innings.id,
      over,
      batter: name,
      batterRuns: outcome.batterRuns,
      extraRuns,
      extraType: outcome.extraType,
      legal,
      wicket: outcome.wicket,
      score,
      commentary: null,
    };
    const standings =
      completedOver || completed ? await leaderboard(id, client) : null;
    await enqueueEvent(client, id, ball);
    if (standings) await enqueueEvent(client, id, standings);
    return { ball, standings, history: scoreContext.deliveries! };
  });
  frames.set(id, { seq: result.ball.seq, innings: result.ball.innings, batters: structuredClone(result.ball.score.batters), deliveries: result.history });
  publish(id, {
    ...result.ball,
    broadcastAt: Date.now(),
    broadcastMonotonicNs: process.hrtime.bigint().toString(),
  });
  if (result.standings) publish(id, result.standings);
  return result.ball;
}
export async function placePick(
  id: string,
  userId: string,
  innings: number,
  over: number,
  bucket: Bucket,
) {
  return transaction(async (client) => {
    const match = await preparedQuery(client,
      "SELECT id FROM matches WHERE id=$1 FOR UPDATE",
      [id],
    );
    if (!match.rowCount)
      throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
    const target = (
      await preparedQuery(client,
        "SELECT status FROM prediction_targets WHERE match_id=$1 AND innings=$2 AND over_number=$3",
        [id, innings, over],
      )
    ).rows[0];
    if (target?.status !== "open")
      throw new HttpError(
        409,
        "PICK_CLOSED",
        "Voting has closed for that over.",
      );
    const pick = (
      await preparedQuery(client,
        `INSERT INTO predictions VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`,
        [randomUUID(), id, innings, over, userId, bucket],
      )
    ).rows[0];
    if (!pick)
      throw new HttpError(
        409,
        "DUPLICATE_PICK",
        "You already picked a bucket for this over.",
      );
    return { ...pick, innings, over, bucket, status: "accepted" };
  });
}
