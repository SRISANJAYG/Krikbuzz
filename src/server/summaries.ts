import { pool } from "./db.js";
import { transaction } from "./store.js";
import { enqueueEvent } from "./events.js";
import type { AiService } from "./ai.js";
import type { Publish } from "./engine.js";
import type { Batter, InningsSummary } from "../shared/types.js";

export async function generateSummary(
  matchId: string,
  inningsId: number,
  ai: AiService,
): Promise<InningsSummary | null> {
  const row = (
    await pool.query(
      `SELECT i.*,m.teams FROM innings i JOIN matches m ON m.id=i.match_id
    WHERE i.match_id=$1 AND i.id=$2 AND i.status='completed'`,
      [matchId, inningsId],
    )
  ).rows[0];
  if (!row) return null;
  if (row.summary) return row.summary;
  const batters: Batter[] = row.batters;
  const highest = Math.max(...batters.map((batter) => batter.runs));
  const leaders = batters
    .filter((batter) => batter.runs === highest)
    .map((batter) => batter.name);
  const overs = (
    await pool.query(
      `SELECT over_number,SUM(batter_runs+extra_runs)::integer AS runs,COUNT(*) FILTER (WHERE legal)::integer AS legal_balls
    FROM deliveries WHERE match_id=$1 AND innings=$2 GROUP BY over_number ORDER BY over_number`,
      [matchId, inningsId],
    )
  ).rows;
  const best = Math.max(0, ...overs.map((over) => over.runs));
  const bestOvers = overs.filter((over) => over.runs === best);
  const facts = {
    score: `${row.teams[row.batting_team]} finished on ${row.runs}/${row.wickets} in ${Math.floor(row.legal_balls / 6)}.${row.legal_balls % 6} overs.`,
    batter: highest
      ? `${leaders.join(" and ")} ${leaders.length > 1 ? "led the batting with" : "top-scored with"} ${highest} runs${leaders.length > 1 ? " each" : ""}.`
      : "No batter scored a run.",
    over: bestOvers.length
      ? `${bestOvers.length > 1 ? "Overs" : "Over"} ${bestOvers.map((over) => `${over.over_number}${over.legal_balls < 6 ? " (unfinished)" : ""}`).join(" and ")} ${bestOvers.length > 1 ? "were the highest-scoring, with" : "was the highest-scoring, with"} ${best} runs${bestOvers.length > 1 ? " each" : ""}, including extras.`
      : "No deliveries were recorded.",
  };
  const arrangement = await ai.arrangeHighlights(facts);
  const summary: InningsSummary = {
    type: "summary",
    innings: inningsId,
    fixture: row.fixture,
    team: row.teams[row.batting_team],
    runs: row.runs,
    wickets: row.wickets,
    legalBalls: row.legal_balls,
    highlights: arrangement.order.map(
      (key) => facts[key as keyof typeof facts],
    ),
    source: arrangement.source,
  };
  return transaction(async (client) => {
    await client.query("SELECT id FROM matches WHERE id=$1 FOR UPDATE", [
      matchId,
    ]);
    const saved = await client.query(
      "UPDATE innings SET summary=$3 WHERE match_id=$1 AND id=$2 AND summary IS NULL RETURNING summary",
      [matchId, inningsId, JSON.stringify(summary)],
    );
    if (saved.rowCount) {
      await enqueueEvent(client, matchId, summary);
      return summary;
    }
    return (
      await client.query(
        "SELECT summary FROM innings WHERE match_id=$1 AND id=$2",
        [matchId, inningsId],
      )
    ).rows[0].summary;
  });
}
export function startSummaries(ai: AiService, publish: Publish) {
  let stopped = false;
  let timer: NodeJS.Timeout;
  let pending: Promise<void> = Promise.resolve();
  async function tick() {
    try {
      const { rows } = await pool.query(
        "SELECT match_id,id FROM innings WHERE status='completed' AND summary IS NULL ORDER BY id DESC LIMIT 2",
      );
      await Promise.all(
        rows.map(async (row) => {
          const summary = await generateSummary(row.match_id, row.id, ai);
          if (summary) publish(row.match_id, summary);
        }),
      );
    } catch (error) {
      console.error("Summary worker retry", (error as Error).message);
    }
    if (!stopped)
      timer = setTimeout(() => {
        pending = tick();
      }, 5000);
  }
  pending = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await pending;
  };
}
