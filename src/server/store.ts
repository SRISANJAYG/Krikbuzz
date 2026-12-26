import type { PoolClient } from "pg";
import { pool, preparedQuery } from "./db.js";
import { HttpError } from "./errors.js";
import { scorecardDetails, type ScoringDelivery } from "./scorecard.js";
import { archivedRows } from "./archives.js";
import type {
  Match,
  BallEvent,
  Leaderboard,
  ChatMessage,
  Batter,
} from "../shared/types.js";

export interface MatchRow {
  id: string;
  title: string;
  teams: string[];
  rosters: string[][];
  fixture: number;
  current_innings: number;
  last_seq: number;
}
export interface InningsRow {
  id: number;
  fixture: number;
  batting_team: number;
  status: string;
  runs: number;
  wickets: number;
  legal_balls: number;
  striker: number;
  non_striker: number;
  next_batter: number;
  batters: Batter[];
  result: string | null;
}
export async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await preparedQuery(client, "BEGIN");
    const result = await work(client);
    await preparedQuery(client, "COMMIT");
    return result;
  } catch (error) {
    await preparedQuery(client, "ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function matchState(
  id: string,
  client?: Pick<PoolClient, "query">,
  committed?: { match: MatchRow; innings: InningsRow; firstRuns: number; deliveries?: ScoringDelivery[] },
): Promise<Match> {
  if (!client)
    return transaction(async (connection) => {
      await preparedQuery(connection,
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      return matchState(id, connection);
    });
  const match: MatchRow = committed?.match || (await preparedQuery(client, "SELECT * FROM matches WHERE id=$1", [id])).rows[0];
  if (!match) throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
  const innings = committed?.innings || (
    await preparedQuery<InningsRow>(client,
      "SELECT * FROM innings WHERE match_id=$1 AND id=$2",
      [id, match.current_innings],
    )
  ).rows[0];
  const first = committed ? { runs: committed.firstRuns } : (
    await preparedQuery(client,
      "SELECT runs FROM innings WHERE match_id=$1 AND fixture=$2 ORDER BY id LIMIT 1",
      [id, match.fixture],
    )
  ).rows[0];
  const targets = (
    await preparedQuery(client,
      `SELECT t.innings,t.over_number AS over,t.status,i.fixture,i.batting_team AS "battingTeam"
       FROM prediction_targets t JOIN innings i ON i.match_id=t.match_id AND i.id=t.innings
       WHERE t.match_id=$1 AND t.status IN ('open','locked') ORDER BY t.innings,t.over_number`,
      [id],
    )
  ).rows;
  const deliveries = committed?.deliveries || (await preparedQuery<ScoringDelivery>(client,
    "SELECT seq,over_number,batter_id,batter_runs,extra_runs,extra_type,legal,wicket FROM deliveries WHERE match_id=$1 AND innings=$2 AND seq<=$3 ORDER BY seq",
    [id, innings.id, match.last_seq],
  )).rows;
  if (committed) committed.deliveries = deliveries;
  return {
    id: match.id,
    title: match.title,
    teams: match.teams,
    fixture: match.fixture,
    innings: innings.id,
    battingTeam: innings.batting_team,
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legal_balls,
    lastSeq: match.last_seq,
    completed: innings.status === "completed",
    target: innings.batting_team === 1 ? first.runs + 1 : null,
    result: innings.result,
    striker: innings.striker,
    nonStriker: innings.non_striker,
    batters: innings.batters,
    predictionTargets: targets,
    details: scorecardDetails(deliveries, match.rosters[1 - innings.batting_team]),
  };
}
export async function balls(
  id: string,
  since: number,
  cutoff = 2147483647,
  limit?: number,
  client: Pick<PoolClient, "query"> = pool,
): Promise<BallEvent[]> {
  if (client === pool) return transaction(async (connection) => {
    await preparedQuery(connection, "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    return balls(id, since, cutoff, limit, connection);
  });
  const { rows } = await preparedQuery(client,
    `SELECT * FROM deliveries WHERE match_id=$1 AND seq>$2 AND seq<=$3 ORDER BY seq ${limit ? "LIMIT $4" : ""}`,
    limit ? [id, since, cutoff, limit] : [id, since, cutoff],
  );
  rows.push(...await archivedRows(client, id, since, cutoff, limit));
  rows.sort((a, b) => a.seq - b.seq);
  if (limit) rows.splice(limit);
  // Upgrade old persisted snapshots at their own sequence, never with later facts.
  const legacyInnings = [...new Set(rows.filter((row) => !row.snapshot.details).map((row) => row.innings))];
  if (legacyInnings.length) {
    const roster = (await preparedQuery(client, "SELECT rosters FROM matches WHERE id=$1", [id])).rows[0].rosters;
    const history = (await preparedQuery<ScoringDelivery & { innings: number }>(client,
      "SELECT seq,innings,over_number,batter_id,batter_runs,extra_runs,extra_type,legal,wicket FROM deliveries WHERE match_id=$1 AND innings=ANY($2::int[]) AND seq<=$3 ORDER BY seq",
      [id, legacyInnings, rows.at(-1)!.seq],
    )).rows;
    const byInnings = new Map<number, ScoringDelivery[]>();
    for (const ball of history) {
      if (!byInnings.has(ball.innings)) byInnings.set(ball.innings, []);
      byInnings.get(ball.innings)!.push(ball);
    }
    for (const row of rows) {
      if (!row.snapshot.details)
        row.snapshot.details = scorecardDetails((byInnings.get(row.innings) || []).filter((ball) => ball.seq <= row.seq), roster[1 - row.snapshot.battingTeam]);
    }
  }
  return rows.map((row) => ({
    type: "ball",
    seq: row.seq,
    innings: row.innings,
    over: row.over_number,
    batter: row.batter_id,
    batterRuns: row.batter_runs,
    extraRuns: row.extra_runs,
    extraType: row.extra_type,
    legal: row.legal,
    wicket: row.wicket,
    score: row.snapshot,
    commentary: row.commentary,
    commentarySource: row.commentary_source,
  }));
}
export async function leaderboard(
  id: string,
  client: Pick<PoolClient, "query"> = pool,
): Promise<Leaderboard> {
  const { rows } = await preparedQuery(client,
    `SELECT m.last_seq AS version, COALESCE((
    SELECT jsonb_agg(s ORDER BY s.rank,s.name,s."userId") FROM (
      SELECT u.id AS "userId",u.name,SUM(r.points)::integer AS points,
      RANK() OVER (ORDER BY SUM(r.points) DESC)::integer AS rank
      FROM predictions p JOIN prediction_results r ON r.prediction_id=p.id JOIN users u ON u.id=p.user_id
      WHERE p.match_id=m.id GROUP BY u.id
    ) s), '[]'::jsonb) AS standings FROM matches m WHERE m.id=$1`,
    [id],
  );
  if (!rows[0]) throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
  return { type: "leaderboard", ...rows[0] };
}
export async function chatHistory(id: string): Promise<ChatMessage[]> {
  const { rows } = await preparedQuery(pool,
    `SELECT 'chat' AS type,c.id::text,u.name,c.text,c.created_at AS "createdAt"
    FROM (SELECT * FROM chat WHERE match_id=$1 ORDER BY id DESC LIMIT 50) c JOIN users u ON u.id=c.user_id ORDER BY c.id`,
    [id],
  );
  return rows;
}
