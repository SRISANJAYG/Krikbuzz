import { test } from "node:test";
import assert from "node:assert/strict";
import { hostedProvider, ProviderError } from "../src/server/ai.js";
import {
  createHostedProvider,
  providerConfig,
} from "../src/server/providers.js";

test("quota errors retain a safe diagnostic and pause repeat provider calls", async () => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.AI_API_KEY;
  const originalModel = process.env.AI_MODEL;
  const originalProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = "openai";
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
    if (originalProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = originalProvider;
  }
});
test("Groq configuration selects its own key, endpoint, and current model", () => {
  const config = providerConfig({
    AI_PROVIDER: "groq",
    GROQ_API_KEY: "groq-test-key",
    AI_API_KEY: "other-provider-test-key",
    AI_BASE_URL: "https://api.openai.com/v1",
    AI_MODEL: "other-model",
  });
  assert.equal(config.apiKey, "groq-test-key");
  assert.equal(config.baseUrl, "https://api.groq.com/openai/v1");
  assert.equal(config.model, "openai/gpt-oss-20b");
  assert.equal(config.requestsPerMinute, 10);
  assert.equal(
    providerConfig({
      AI_PROVIDER: "groq",
      AI_API_KEY: "other-provider-test-key",
    }).apiKey,
    "",
  );
  assert.throws(() => providerConfig({ AI_PROVIDER: "unknown" }));
  assert.throws(() =>
    providerConfig({
      AI_PROVIDER: "custom",
      AI_BASE_URL: "http://remote.example.test",
    }),
  );
});
test("legacy OpenAI and explicit local custom endpoints remain supported", () => {
  const legacy = providerConfig({
    AI_API_KEY: "legacy-test-key",
    AI_MODEL: "legacy-model",
  });
  assert.equal(legacy.name, "openai");
  assert.equal(legacy.apiKey, "legacy-test-key");
  const local = providerConfig({
    AI_PROVIDER: "custom",
    AI_BASE_URL: "http://127.0.0.1:9999/v1",
    AI_API_KEY: "local-test-key",
    AI_MODEL: "local-model",
  });
  assert.equal(local.baseUrl, "http://127.0.0.1:9999/v1");
});
test("Groq sends JSON requests with its selected key and low reasoning", async () => {
  const config = providerConfig({
    AI_PROVIDER: "groq",
    GROQ_API_KEY: "groq-test-key",
  });
  const provider = createHostedProvider(() => config, {
    fetch: async (url, options) => {
      assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
      assert.equal(
        (options!.headers as Record<string, string>).Authorization,
        "Bearer groq-test-key",
      );
      const body = JSON.parse(options!.body as string);
      assert.equal(body.model, "openai/gpt-oss-20b");
      assert.equal(body.reasoning_effort, "low");
      assert.equal(body.response_format.type, "json_object");
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"allow":true}' } }],
        }),
      );
    },
  });
  assert.deepEqual(
    await provider("Moderate JSON", {}, { task: "moderation" }),
    { allow: true },
  );
});
test("background budgets reserve interactive capacity and preserve the concurrency cap", async () => {
  const config = providerConfig({
    AI_PROVIDER: "groq",
    GROQ_API_KEY: "groq-test-key",
    AI_MAX_REQUESTS_PER_MINUTE: "100",
    AI_MAX_REQUESTS_PER_DAY: "100",
    AI_BACKGROUND_REQUESTS_PER_MINUTE: "1",
    AI_MAX_CONCURRENCY: "4",
  });
  let calls = 0;
  const provider = createHostedProvider(() => config, {
    fetch: async () => {
      calls++;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"allow":true}' } }],
        }),
      );
    },
  });
  await provider("Background JSON", {}, { task: "commentary" });
  await assert.rejects(
    provider("Background JSON", {}, { task: "summary" }),
    (error: unknown) =>
      error instanceof ProviderError &&
      error.code === "background_budget_reached",
  );
  await provider("Interactive JSON", {}, { task: "moderation" });
  assert.equal(calls, 2);
  const pending: (() => void)[] = [];
  const concurrent = createHostedProvider(() => config, {
    fetch: async () => {
      await new Promise<void>((resolve) => pending.push(resolve));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "{}" } }] }),
      );
    },
  });
  const operations = Array.from({ length: 5 }, () =>
    concurrent("JSON", {}, { task: "ask" }),
  );
  const completed = Promise.allSettled(operations);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pending.length, 4);
  pending.forEach((resolve) => resolve());
  const results = await completed;
  assert.equal(
    results.filter((result) => result.status === "rejected").length,
    1,
  );
});
test("upstream rate-limit Retry-After is respected and then recovers", async () => {
  const config = providerConfig({
    AI_PROVIDER: "groq",
    GROQ_API_KEY: "groq-test-key",
  });
  let now = 0;
  let calls = 0;
  const provider = createHostedProvider(() => config, {
    clock: () => now,
    fetch: async () => {
      calls++;
      if (calls === 1)
        return new Response(
          JSON.stringify({ error: { code: "rate_limit_exceeded" } }),
          { status: 429, headers: { "Retry-After": "2" } },
        );
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"allow":true}' } }],
        }),
      );
    },
  });
  await assert.rejects(provider("JSON", {}));
  await assert.rejects(provider("JSON", {}));
  assert.equal(calls, 1);
  now = 2001;
  assert.deepEqual(await provider("JSON", {}), { allow: true });
  assert.equal(calls, 2);
});

test("default Groq budget admits a short five-message burst after background token pressure", async () => {
  const config = providerConfig({ AI_PROVIDER: "groq", GROQ_API_KEY: "groq-test-key" });
  let calls = 0;
  const provider = createHostedProvider(() => config, {
    fetch: async () => {
      calls++;
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"allow":true}' } }] }));
    },
  });
  const commentary = ["a", "b", "c"].map((line) =>
    provider("Generate commentary", { delivery: line.repeat(1500) }, { task: "commentary" }));
  await Promise.allSettled(commentary);
  assert.equal(calls, 2, "only two background calls can be in flight");
  await provider("Generate commentary", { delivery: "x".repeat(1500) }, { task: "commentary" });
  await assert.rejects(
    provider("Generate commentary", { delivery: "y".repeat(1500) }, { task: "commentary" }),
    /background_budget_reached/,
  );
  const approvals = await Promise.all(Array.from({ length: 5 }, () =>
    provider("Moderate a cricket chat message and return a boolean decision.", { text: "Great batting!" }, { task: "moderation" }),
  ));
  assert.equal(approvals.length, 5);
  assert.equal(calls, 8);
});
