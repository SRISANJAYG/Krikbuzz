import { z } from "zod";
import type { BallEvent, CommentarySource, Match } from "../shared/types.js";

export type CommentaryBall = Pick<BallEvent,
  "seq" | "batter" | "batterRuns" | "extraRuns" | "extraType" | "wicket"
> & { score: Pick<Match, "runs" | "wickets"> };

export interface CommentaryLine {
  seq: number;
  text: string;
  source: CommentarySource;
}

export const commentaryPrompt = [
  'Write one concise cricket commentary line per delivery. Return {"lines":[{"seq":1,"line":"..."}]} with every input seq exactly once.',
  "Use only the matching row. Use the exact batter name and the runs/extra/score strings from that row. Never mention shots, fielders, or context.",
  "Use one of these sentence forms (replace the brace fields with values).",
  'wicket: "{batter} is dismissed" or "{batter} loses their wicket".',
  'dot: "{batter} adds no runs" or "A dot ball to {batter}".',
  'runs: "{batter} adds {runs}", "{batter} scores {runs}", or "{runs} to {batter}" (capitalize if needed).',
  'wide: "Wide ball adds {extras}" or "A wide to {batter} adds {extras}".',
  'no-ball: "No-ball to {batter}: {runs} off the bat and {extras}" or "{batter} scores {runs} off a no-ball with {extras}".',
  'Finish with a period, or append ", and the score is {score}." or ", taking the score to {score}."',
].join("\n");

const quantity = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;

export function commentaryFacts(ball: CommentaryBall) {
  const outcome = ball.wicket ? "wicket" as const : ball.extraType ||
    (ball.batterRuns ? "runs" as const : "dot" as const);
  return {
    seq: ball.seq,
    outcome,
    batter: ball.batter,
    runs: quantity(ball.batterRuns, "run"),
    extras: quantity(ball.extraRuns, "extra"),
    score: `${ball.score.runs}/${ball.score.wickets}`,
  };
}

function clauses(ball: CommentaryBall): string[] {
  const { batter, runs, extras, outcome } = commentaryFacts(ball);
  switch (outcome) {
    case "wicket": return [`${batter} is dismissed`, `${batter} loses their wicket`];
    case "dot": return [`${batter} adds no runs`, `A dot ball to ${batter}`];
    case "runs": return [`${batter} adds ${runs}`, `${batter} scores ${runs}`, `${runs} to ${batter}`];
    case "wide": return [`Wide ball adds ${extras}`, `A wide to ${batter} adds ${extras}`];
    case "no-ball": return [
      `No-ball to ${batter}: ${runs} off the bat and ${extras}`,
      `${batter} scores ${runs} off a no-ball with ${extras}`,
    ];
  }
}

export function factualCommentary(ball: CommentaryBall) {
  const { score } = commentaryFacts(ball);
  return `${clauses(ball)[0]}, and the score is ${score}.`;
}

const output = z.object({
  lines: z.array(z.object({ seq: z.number().int(), line: z.string().trim().min(1).max(180) }).strict()).max(12),
}).strict();

export function validateCommentary(batch: CommentaryBall[], response: unknown) {
  const parsed = output.parse(response);
  const lines = new Map(parsed.lines.map((item) => [item.seq, item.line]));
  if (parsed.lines.length !== batch.length || lines.size !== batch.length ||
      batch.some((ball) => !lines.has(ball.seq)))
    throw new Error("Commentary response did not map one line to every delivery");

  return batch.map((ball): CommentaryLine => {
    const line = lines.get(ball.seq)!;
    const { score } = commentaryFacts(ball);
    const endings = [".", `, and the score is ${score}.`, `, taking the score to ${score}.`];
    if (clauses(ball).some((clause) => endings.some((ending) => line === clause + ending)))
      return { seq: ball.seq, text: line, source: "provider" };
    return { seq: ball.seq, text: factualCommentary(ball), source: "fallback" };
  });
}
