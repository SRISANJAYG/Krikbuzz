import { test } from "node:test";
import assert from "node:assert/strict";
import { hostedProvider, ProviderError } from "../src/server/ai.js";

test("quota errors retain a safe diagnostic and pause repeat provider calls", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.AI_API_KEY;
  const originalModel = process.env.AI_MODEL;
  const originalClock = Date.now;
  let now = originalClock();
  Date.now = () => now;
  let calls = 0;
  process.env.AI_API_KEY = "integration-test-key";
  process.env.AI_MODEL = "integration-test-model";
  globalThis.fetch = async () => {
    calls++;
    return new Response(
      JSON.stringify({
        error: {
          code: "credit_balance_exhausted",
          message: "Private provider message",
        },
      }),
      { status: 429 },
    );
  };
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      now += 120000;
      await assert.rejects(
        hostedProvider("Return JSON", {}),
        (error: unknown) => {
          assert(error instanceof ProviderError);
          assert.equal(error.status, 429);
          assert.equal(error.code, "credit_balance_exhausted");
          assert(!error.message.includes("Private provider message"));
          return true;
        },
      );
    }
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
    Date.now = originalClock;
    if (originalKey === undefined) delete process.env.AI_API_KEY;
    else process.env.AI_API_KEY = originalKey;
    if (originalModel === undefined) delete process.env.AI_MODEL;
    else process.env.AI_MODEL = originalModel;
  }
});
