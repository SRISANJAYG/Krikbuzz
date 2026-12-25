import { z } from "zod";
import { pool } from "./db.js";
import { matchState, transaction } from "./store.js";
import { enqueueEvent } from "./events.js";
import { HttpError } from "./errors.js";
import type { Publish } from "./engine.js";
import {
  commentaryFacts, commentaryPrompt, factualCommentary, validateCommentary,
  type CommentaryBall, type CommentaryLine,
} from "./commentary.js";

import { hostedProvider, type Provider } from "./providers.js";
export { hostedProvider, ProviderError } from "./providers.js";
export type { Provider } from "./providers.js";
const classification = z.object({
  intent: z.enum([
    "score",
    "run-rate",
    "top-scorer",
    "recent",
    "unsupported",
    "clarify",
  ]),
  scope: z.enum(["innings", "fixture"]),
});
function deterministicIntent(question: string): z.infer<typeof classification> {
  const scope = /fixture|whole match|both innings/i.test(question)
    ? "fixture"
    : "innings";
  if (/previous|yesterday|last match|other innings/i.test(question))
    return { intent: "clarify", scope };
  if (/top scor|leading (batter|scorer)|most runs|highest scor/i.test(question))
    return { intent: "top-scorer", scope };
  if (/run.?rate/i.test(question)) return { intent: "run-rate", scope };
  if (/recent|last (ball|deliver|few)|latest (ball|deliver)/i.test(question))
    return { intent: "recent", scope };
  if (/score|how many runs|who.*(winning|won)|target/i.test(question))
    return { intent: "score", scope };
  return { intent: "unsupported", scope };
}
export class AiService {
  fallbackCount = 0;
  constructor(private provider: Provider = hostedProvider) {}
  async arrangeHighlights(facts: Record<string, string>) {
    try {
      const result = z
        .object({
          order: z
            .array(z.enum(["score", "batter", "over"]))
            .length(3)
            .refine((items) => new Set(items).size === 3),
        })
        .parse(
          await this.provider(
            'Arrange three factual cricket innings highlights. Return {"order":["score","batter","over"]}, using each key exactly once. Choose the most readable order.',
            facts,
            { task: "summary" },
          ),
        );
      return { order: result.order, source: "hosted" as const };
    } catch {
      this.fallbackCount++;
      return {
        order: ["score", "batter", "over"],
        source: "fallback" as const,
      };
    }
  }
  async moderate(text: string) {
    try {
      const result = z
        .object({ allow: z.boolean() })
        .parse(
          await this.provider(
            'Moderate a cricket fan chat message. Block abuse, hateful language, threats, harassment, and sexual content. Return {"allow":true} or {"allow":false}.',
            { text },
            { task: "moderation" },
          ),
        );
      if (!result.allow)
        throw new HttpError(
          422,
          "CHAT_BLOCKED",
          "That message was blocked. Please keep the conversation respectful.",
        );
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(
        503,
        "MODERATION_UNAVAILABLE",
        "Chat moderation is temporarily unavailable. Please try again later.",
        error,
      );
    }
  }
  commentaryFallback(batch: CommentaryBall[]): CommentaryLine[] {
    this.fallbackCount += batch.length;
    return batch.map((ball) => ({
      seq: ball.seq, text: factualCommentary(ball), source: "fallback",
    }));
  }
  async commentary(batch: CommentaryBall[]): Promise<CommentaryLine[]> {
    if (!batch.length) return [];
    try {
      const result = await this.provider(
        commentaryPrompt, { deliveries: batch.map(commentaryFacts) }, { task: "commentary" },
      );
      const lines = validateCommentary(batch, result);
      this.fallbackCount += lines.filter((line) => line.source === "fallback").length;
      return lines;
    } catch {
      return this.commentaryFallback(batch);
    }
  }
  async ask(id: string, question: string) {
    const state = await matchState(id);
    let intent = deterministicIntent(question);
    try {
      intent = classification.parse(
        await this.provider(
          'Classify a question about the current cricket match. Return JSON with exactly two fields. intent must be one of score, run-rate, top-scorer, recent, unsupported, clarify. scope must be innings or fixture. Example: {"intent":"score","scope":"innings"}. Default scope is innings. Unsupported questions include player biographies, forecasts, and external matches. Use clarify for ambiguous historical scope.',
          { question },
          { task: "ask" },
        ),
      );
    } catch {
      this.fallbackCount++;
    }
    const scope =
      intent.scope === "fixture"
        ? `fixture ${state.fixture}`
        : `innings ${state.innings}`;
    const bound = `As of ball #${state.lastSeq}, in ${scope}`;
    if (intent.intent === "unsupported")
      return "I can answer questions about this match’s score, run rate, top scorer, and recent deliveries.";
    if (intent.intent === "clarify")
      return "Do you mean the visible innings or both innings of the current fixture?";
    if (
      (intent.intent === "score" || intent.intent === "run-rate") &&
      intent.scope === "fixture"
    )
      return "Please choose an innings for score or run rate. I can compare top scorers or recent deliveries across the current fixture.";
    if (intent.intent === "score")
      return `${bound}, ${state.teams[state.battingTeam]} are ${state.runs}/${state.wickets} after ${Math.floor(state.legalBalls / 6)}.${state.legalBalls % 6} overs.${state.target ? ` Target ${state.target}.` : ""}${state.result ? ` ${state.result}.` : ""}`;
    if (intent.intent === "run-rate")
      return state.legalBalls
        ? `${bound}, the run rate is ${((state.runs * 6) / state.legalBalls).toFixed(2)} runs per over.`
        : `${bound}, run rate is unavailable before the first legal ball.`;
    const deliveries = (
      await pool.query(
        `SELECT d.* FROM deliveries d JOIN innings i ON i.match_id=d.match_id AND i.id=d.innings
      WHERE d.match_id=$1 AND d.seq<=$2 AND ${intent.scope === "fixture" ? "i.fixture=$3" : "i.id=$3"} ORDER BY d.seq`,
        [
          id,
          state.lastSeq,
          intent.scope === "fixture" ? state.fixture : state.innings,
        ],
      )
    ).rows;
    if (!deliveries.length)
      return `${bound}, no deliveries have been recorded.`;
    if (intent.intent === "recent")
      return `${bound}, the last ${Math.min(5, deliveries.length)} deliveries were ${deliveries
        .slice(-5)
        .map(
          (ball) =>
            `#${ball.seq} ${ball.wicket ? "wicket" : `${ball.batter_runs + ball.extra_runs} run${ball.batter_runs + ball.extra_runs === 1 ? "" : "s"}${ball.extra_type ? ` (${ball.extra_type})` : ""}`}`,
        )
        .join(", ")}.`;
    const runs = new Map<string, number>();
    for (const ball of deliveries)
      runs.set(
        ball.batter_id,
        (runs.get(ball.batter_id) || 0) + ball.batter_runs,
      );
    const top = Math.max(...runs.values());
    const leaders = [...runs]
      .filter(([, value]) => value === top)
      .map(([name]) => name);
    return `${bound}, ${leaders.join(" and ")} ${leaders.length > 1 ? "are joint top scorers" : "is the top scorer"} with ${top} runs${leaders.length > 1 ? " each" : ""}.`;
  }
}
export function startCommentary(
  ai: AiService,
  publish: Publish,
  options = {
    batchSize: z.coerce.number().int().min(1).max(12).parse(process.env.AI_COMMENTARY_BATCH_SIZE || 10),
    maxWaitMs: z.coerce.number().int().min(0).max(30000).parse(process.env.AI_COMMENTARY_WAIT_MS || 21000),
  },
) {
  let stopped = false;
  let timer: NodeJS.Timeout;
  let running: Promise<void> = Promise.resolve();
  async function tick() {
    try {
      const { rows } = await pool.query<CommentaryBall & { match_id: string; age: number }>({
        name: "pending-commentary-batch-v2",
        text: `WITH pending AS (SELECT * FROM deliveries
         WHERE commentary IS NULL AND match_id=(
           SELECT match_id FROM deliveries WHERE commentary IS NULL ORDER BY created_at,match_id,seq LIMIT 1
         ) ORDER BY created_at,seq LIMIT $1)
         SELECT match_id,seq,batter_id AS batter,batter_runs AS "batterRuns",
          extra_runs AS "extraRuns",extra_type AS "extraType",wicket,
          jsonb_build_object('runs',snapshot->'runs','wickets',snapshot->'wickets') AS score,
          EXTRACT(EPOCH FROM now()-created_at)*1000 AS age
         FROM pending WHERE (SELECT count(*) FROM pending)=$1
           OR (SELECT EXTRACT(EPOCH FROM now()-min(created_at))*1000 FROM pending)>=$2
         ORDER BY created_at,seq`,
        values: [options.batchSize, options.maxWaitMs],
      });
      if (rows.length && (rows.length === options.batchSize || rows[0].age >= options.maxWaitMs)) {
        const matchId = rows[0].match_id;
        // Drain old backlog without spending interactive quota on stale deliveries.
        const stale = rows.filter((row) => row.age > 60000);
        const fresh = rows.filter((row) => row.age <= 60000);
        const completed = [...ai.commentaryFallback(stale), ...await ai.commentary(fresh)];
        const events = await transaction(async (client) => {
          await client.query("SELECT id FROM matches WHERE id=$1 FOR UPDATE", [matchId]);
          const saved = [];
          for (const { seq, text, source } of completed) {
            const result = await client.query(
              "UPDATE deliveries SET commentary=$3,commentary_source=$4 WHERE match_id=$1 AND seq=$2 AND commentary IS NULL",
              [matchId, seq, text, source],
            );
            if (!result.rowCount) continue;
            const event = { type: "commentary" as const, seq, text, source };
            await enqueueEvent(client, matchId, event);
            saved.push(event);
          }
          return saved;
        });
        for (const event of events) publish(matchId, event);
      }
    } catch (error) {
      console.error("Commentary worker failed", (error as Error).message);
    }
    if (!stopped)
      timer = setTimeout(() => {
        running = tick();
      }, 2000);
  }
  running = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
