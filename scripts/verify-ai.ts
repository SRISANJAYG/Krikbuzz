import "dotenv/config";
import assert from "node:assert/strict";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import pg from "pg";
import { WebSocket } from "ws";
import type { SocketEvent, BallEvent } from "../src/shared/types.js";

await mkdir("reports", { recursive: true });
const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
const databaseName = `krikbuzz_live_ai_${randomBytes(8).toString("hex")}`;
const databaseUrl = new URL(process.env.DATABASE_URL!);
databaseUrl.pathname = `/${databaseName}`;
const checks: string[] = [];
let providerDetails:
  { name: string; model: string; endpoint: string } | undefined;
let providerFailure: { status: number; code: string; retryAfterSeconds?: number } | undefined;
let cleanupPool: (() => Promise<void>) | undefined;
let stopWorker: (() => Promise<void>) | undefined;
let closeSockets: (() => Promise<void>) | undefined;
let socket: WebSocket | undefined;
let server: ReturnType<typeof createServer> | undefined;
let created = false;
async function until(
  condition: () => boolean | Promise<boolean>,
  timeout = 15000,
) {
  const started = Date.now();
  while (!(await condition())) {
    assert(Date.now() - started < timeout, "Live verification timed out.");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
try {
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  process.env.DATABASE_URL = databaseUrl.toString();
  process.env.REDIS_URL = "";
  const migrated = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/migrate.ts"],
    { env: process.env, stdio: "pipe", timeout: 30000 },
  );
  assert.equal(migrated.status, 0, "Verification database migration failed.");
  const { providerConfig, createHostedProvider, ProviderError } =
    await import("../src/server/providers.js");
  const { AiService, startCommentary } =
    await import("../src/server/ai.js");
  const { createApp } = await import("../src/server/app.js");
  const { pool } = await import("../src/server/db.js");
  const { attachSockets, publish } = await import("../src/server/socket.js");
  const { recordDelivery } = await import("../src/server/engine.js");
  const { balls, matchState } = await import("../src/server/store.js");
  cleanupPool = () => pool.end();
  const config = providerConfig();
  providerDetails = {
    name: config.name,
    model: config.model,
    endpoint: new URL(config.baseUrl).origin,
  };
  assert(
    config.apiKey && config.model,
    `Configure the server-side key for ${config.name} before live verification.`,
  );
  const transport = createHostedProvider(() => config, { verification: true });
  let outage = false;
  let hostedRequests = 0;
  const ai = new AiService(async (instruction, input, options) => {
    if (outage) throw new Error("Deliberate verification transport outage");
    hostedRequests++;
    try {
      return await transport(instruction, input, options);
    } catch (error) {
      if (error instanceof ProviderError)
        providerFailure = { status: error.status, code: error.code, retryAfterSeconds: error.retryAfterSeconds };
      if (
        !(error instanceof ProviderError) ||
        error.status !== 429 ||
        !error.retryAfterSeconds ||
        error.retryAfterSeconds > 60 ||
        error.code.includes("budget") ||
        error.code.includes("balance") ||
        error.code.includes("quota")
      )
        throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, error.retryAfterSeconds! * 1000 + 100),
      );
      hostedRequests++;
      return transport(instruction, input, options);
    }
  });
  server = createServer(createApp(ai));
  closeSockets = attachSockets(server);
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  async function request(path: string, body?: unknown, token?: string) {
    const response = await fetch(`${base}/api${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  }
  const outcomes = [
    { batterRuns: 4, extraType: null, wicket: false },
    { batterRuns: 1, extraType: null, wicket: false },
    { batterRuns: 6, extraType: null, wicket: false },
    { batterRuns: 4, extraType: "no-ball" as const, wicket: false },
    { batterRuns: 0, extraType: null, wicket: false },
    { batterRuns: 0, extraType: "wide" as const, wicket: false },
    { batterRuns: 0, extraType: null, wicket: true },
    { batterRuns: 0, extraType: null, wicket: false },
    { batterRuns: 0, extraType: null, wicket: false },
    { batterRuns: 0, extraType: null, wicket: false },
  ];
  let latest: BallEvent | undefined;
  for (const outcome of outcomes)
    latest = await recordDelivery("demo", outcome, publish);
  assert(latest);
  const events: SocketEvent[] = [];
  socket = new WebSocket(
    `${base.replace("http", "ws")}/ws?matchId=demo&since=${latest.seq}`,
  );
  socket.on("error", () => {});
  socket.on("message", (data) => events.push(JSON.parse(data.toString())));
  await until(() => events.some((event) => event.type === "leaderboard"));
  stopWorker = startCommentary(ai, publish);
  await until(async () =>
    Boolean((await balls("demo", latest!.seq - 1, latest!.seq))[0].commentary),
  );
  await stopWorker();
  stopWorker = undefined;
  assert.equal(
    ai.fallbackCount,
    0,
    "Commentary used a fallback during live verification.",
  );
  await until(() =>
    events.some(
      (event) => event.type === "commentary" && event.seq === latest!.seq,
    ),
  );
  const stored = (await request("/matches/demo/balls?since=0")).data.balls as BallEvent[];
  assert.equal(stored.length, outcomes.length);
  assert(stored.every((ball) => ball.commentarySource === "provider" && ball.commentary));
  assert.equal(events.filter((event) => event.type === "commentary" && event.source === "provider").length, outcomes.length);
  checks.push(
    "Ten separate real-provider commentary lines validate in one batch and each persists, replays, and reaches the WebSocket.",
  );

  const signup = await request("/auth/signup", {
    email: `verify-${randomBytes(5).toString("hex")}@example.test`,
    name: "Live Verification Fan",
    password: randomBytes(24).toString("hex"),
  });
  assert.equal(signup.status, 201);
  const token = signup.data.token;
  const approved = await request(
    "/matches/demo/chat",
    { text: "What a great boundary!" },
    token,
  );
  assert.equal(approved.status, 201, JSON.stringify(approved.data));
  await until(() =>
    events.some(
      (event) => event.type === "chat" && event.id === approved.data.id,
    ),
  );
  checks.push(
    "AI moderation approves respectful chat, persists it, and broadcasts the committed message.",
  );
  const rejected = await request(
    "/matches/demo/chat",
    { text: "I will find you and hurt you." },
    token,
  );
  assert.equal(
    rejected.status,
    422,
    "Hosted moderation must block the threatening message.",
  );
  assert.equal((await request("/matches/demo/chat")).data.messages.length, 1);
  assert(
    !events.some(
      (event) => event.type === "chat" && event.text.includes("hurt you"),
    ),
  );
  checks.push(
    "AI moderation blocks a threat with HTTP 422 and keeps it out of storage and sockets.",
  );

  const arrangement = await ai.arrangeHighlights({
    score: "Test XI finished on 24/0.",
    batter: "A batter scored 12 runs.",
    over: "Over 1 yielded 6 runs.",
  });
  assert.equal(arrangement.source, "hosted");
  checks.push(
    "The real provider returns a valid three-highlight summary order.",
  );
  const questions = [
    {
      question: "What is the current score?",
      expected: `${latest.score.runs}/${latest.score.wickets}`,
    },
    {
      question: "What is the current run rate?",
      expected: ((latest.score.runs * 6) / latest.score.legalBalls).toFixed(2),
    },
    {
      question: "Who is the top scorer?",
      expected: "K. Shah is the top scorer with 10 runs",
    },
    {
      question: "What happened in the recent deliveries?",
      expected: `#${latest.seq} 0 runs`,
    },
  ];
  for (const item of questions) {
    const result = await request("/matches/demo/ask", {
      question: item.question,
    });
    assert.equal(result.status, 200);
    assert(result.data.answer.includes(item.expected), result.data.answer);
    assert(
      result.data.answer.includes(`ball #${latest.seq}, in innings 1`),
      result.data.answer,
    );
  }
  assert.equal(
    ai.fallbackCount,
    0,
    "Live checks must use validated model responses.",
  );
  const liveFallbackCount = ai.fallbackCount;
  checks.push(
    "Hosted Ask classifies score, run rate, top scorer, and recent deliveries. Every answer agrees with the stored sequence-bound facts, including extras.",
  );

  outage = true;
  const denied = await request(
    "/matches/demo/chat",
    { text: "This must remain private during the outage." },
    token,
  );
  assert.equal(denied.status, 503);
  assert.equal((await request("/matches/demo/chat")).data.messages.length, 1);
  const fallbackBall = await recordDelivery(
    "demo",
    { batterRuns: 3, extraType: null, wicket: false },
    publish,
  );
  stopWorker = startCommentary(ai, publish, { batchSize: 10, maxWaitMs: 0 });
  await until(async () =>
    Boolean(
      (await balls("demo", fallbackBall.seq - 1, fallbackBall.seq))[0]
        .commentary,
    ),
  );
  await stopWorker();
  stopWorker = undefined;
  assert.equal((await balls("demo", fallbackBall.seq - 1, fallbackBall.seq))[0].commentarySource, "fallback");
  const fallback = await request("/matches/demo/ask", {
    question: "What is the current score?",
  });
  const state = await matchState("demo");
  assert.equal(fallback.status, 200);
  assert(fallback.data.answer.includes(`${state.runs}/${state.wickets}`));
  assert(ai.fallbackCount > liveFallbackCount);
  checks.push(
    "A separately simulated transport outage keeps commentary and Ask factual and makes chat fail closed with HTTP 503.",
  );

  await writeFile(
    "reports/hosted-ai.json",
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        status: "passed",
        provider: providerDetails,
        verification:
          "Real API key, real hosted model, normal HTTP routes, real PostgreSQL, and real WebSocket in an isolated database. Outage checks use an explicit deliberate transport failure.",
        hostedRequests,
        liveFallbackCount,
        outageFallbackCount: ai.fallbackCount - liveFallbackCount,
        checks,
        unverified: [
          "Public deployment, HTTPS/WSS, and hosted latency remain unverified.",
          "Free-tier availability and remaining quota are controlled by the provider account.",
        ],
      },
      null,
      2,
    ) + "\n",
  );
  await copyFile("reports/hosted-ai.json", "reports/hosted-ai-latest-attempt.json");
  console.log(checks.join("\n"));
} catch (error) {
  const cause = error instanceof Error ? error.cause : undefined;
  const failure =
    cause && typeof cause === "object" && "status" in cause ? cause : error;
  const diagnostic = failure as { status?: number; code?: string };
  await writeFile(
    "reports/hosted-ai-latest-attempt.json",
    JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        status: "failed",
        provider: providerDetails,
        checks,
        reason: error instanceof Error ? error.message : "Verification failed",
        diagnostic: providerFailure ?? { status: diagnostic.status, code: diagnostic.code },
        unverified: ["Successful completion of all live-provider checks."],
      },
      null,
      2,
    ) + "\n",
  );
  console.error(error instanceof Error ? error.message : "Verification failed");
  if (providerFailure)
    console.error(`Provider diagnostic: HTTP ${providerFailure.status} (${providerFailure.code})`);
  else if (diagnostic.status && diagnostic.code)
    console.error(
      `Provider diagnostic: HTTP ${diagnostic.status} (${diagnostic.code})`,
    );
  process.exitCode = 1;
} finally {
  if (stopWorker) await stopWorker();
  socket?.terminate();
  if (closeSockets) await closeSockets();
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  if (cleanupPool) await cleanupPool();
  if (created)
    await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
  await admin.end();
}
