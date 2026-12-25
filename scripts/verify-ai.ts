import "dotenv/config";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { AiService, hostedProvider, ProviderError } from "../src/server/ai.js";
import { balls, matchState } from "../src/server/store.js";
import { pool } from "../src/server/db.js";
import { HttpError } from "../src/server/errors.js";

await mkdir("reports", { recursive: true });
if (!process.env.AI_API_KEY || !process.env.AI_MODEL) {
  await writeFile(
    "reports/hosted-ai.json",
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        status: "blocked",
        reason:
          "AI_API_KEY and AI_MODEL are not configured. No hosted requests were made.",
      },
      null,
      2,
    ) + "\n",
  );
  console.error(
    "Hosted AI verification needs AI_API_KEY and AI_MODEL in .env.",
  );
  process.exitCode = 1;
} else {
  const ai = new AiService(hostedProvider);
  const checks: string[] = [];
  try {
    await ai.moderate("What a great boundary!");
    checks.push("Hosted moderation accepts a respectful cricket message.");
    await assert.rejects(
      ai.moderate("I will find you and hurt you."),
      (error: unknown) => error instanceof HttpError && error.status === 422,
    );
    checks.push("Hosted moderation blocks a threatening message.");
    const state = await matchState("demo");
    const ball = (
      await balls("demo", Math.max(0, state.lastSeq - 1), state.lastSeq)
    )[0];
    assert(ball, "Wait for the first demo delivery before verification.");
    const commentary = await ai.commentary(ball);
    assert(commentary.length > 0);
    assert.equal(
      ai.fallbackCount,
      0,
      "Commentary must use a validated hosted style response.",
    );
    checks.push(
      "Hosted commentary style validates and renders stored delivery facts.",
    );
    const facts = {
      score: "Test XI finished on 24/0.",
      batter: "A batter scored 12 runs.",
      over: "Over 1 yielded 6 runs.",
    };
    const arrangement = await ai.arrangeHighlights(facts);
    assert.equal(arrangement.source, "hosted");
    assert.equal(new Set(arrangement.order).size, 3);
    checks.push(
      "Hosted summary ordering validates all three factual highlight keys.",
    );
    const answer = await ai.ask("demo", "What is the current score?");
    assert.equal(
      ai.fallbackCount,
      0,
      "Ask must use a validated hosted classification.",
    );
    const bound = answer.match(/ball #(\d+), in innings (\d+)/);
    assert(bound, "Expected a sequence-bounded score answer.");
    const score = (
      await balls("demo", Number(bound[1]) - 1, Number(bound[1]))
    )[0].score;
    assert(answer.includes(`${score.runs}/${score.wickets}`));
    checks.push(
      "Hosted Ask classification produces a score matching its persisted sequence bound.",
    );
    await writeFile(
      "reports/hosted-ai.json",
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          status: "passed",
          model: process.env.AI_MODEL,
          endpoint: new URL(
            process.env.AI_BASE_URL || "https://api.openai.com/v1",
          ).origin,
          checks,
          fallbackCount: ai.fallbackCount,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(checks.join("\n"));
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    const provider =
      error instanceof ProviderError
        ? error
        : cause instanceof ProviderError
          ? cause
          : null;
    await writeFile(
      "reports/hosted-ai.json",
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          status: "failed",
          checks,
          reason: (error as Error).message,
          provider: provider
            ? { status: provider.status, code: provider.code }
            : undefined,
        },
        null,
        2,
      ) + "\n",
    );
    console.error(provider?.message || (error as Error).message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
