import type { PoolClient } from "pg";
import { pool } from "./db.js";
import { HttpError } from "./errors.js";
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
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export async function matchState(
  id: string,
  client?: Pick<PoolClient, "query">,
): Promise<Match> {
  if (!client)
    return transaction(async (connection) => {
      await connection.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      return matchState(id, connection);
    });
  const { rows } = await client.query("SELECT * FROM matches WHERE id=$1", [
    id,
  ]);
  if (!rows[0]) throw new HttpError(404, "MATCH_NOT_FOUND", "Match not found.");
  const match: MatchRow = rows[0];
  const innings = (
    await client.query<InningsRow>(
      "SELECT * FROM innings WHERE match_id=$1 AND id=$2",
      [id, match.current_innings],
    )
  ).rows[0];
  const first = (
    await client.query(
      "SELECT runs FROM innings WHERE match_id=$1 AND fixture=$2 ORDER BY id LIMIT 1",
      [id, match.fixture],
    )
  ).rows[0];
  const targets = (
    await client.query(
      "SELECT innings, over_number AS over,status FROM prediction_targets WHERE match_id=$1 AND status IN ('open','locked') ORDER BY innings,over_number",
      [id],
    )
  ).rows;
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
  };
}
export async function balls(
  id: string,
  since: number,
  cutoff = 2147483647,
  limit?: number,
  client: Pick<PoolClient, "query"> = pool,
): Promise<BallEvent[]> {
  const { rows } = await client.query(
    `SELECT * FROM deliveries WHERE match_id=$1 AND seq>$2 AND seq<=$3 ORDER BY seq ${limit ? "LIMIT $4" : ""}`,
    limit ? [id, since, cutoff, limit] : [id, since, cutoff],
  );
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
  }));
}
export async function leaderboard(
  id: string,
  client: Pick<PoolClient, "query"> = pool,
): Promise<Leaderboard> {
  const { rows } = await client.query(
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
  const { rows } = await pool.query(
    `SELECT 'chat' AS type,c.id::text,u.name,c.text,c.created_at AS "createdAt"
    FROM (SELECT * FROM chat WHERE match_id=$1 ORDER BY id DESC LIMIT 50) c JOIN users u ON u.id=c.user_id ORDER BY c.id`,
    [id],
  );
  return rows;
}
