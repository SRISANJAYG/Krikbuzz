import "dotenv/config";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  spawn,
  spawnSync,
  execFileSync,
  type ChildProcess,
} from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { WebSocket } from "ws";
import pg from "pg";
import type {
  BallEvent,
  ChatMessage,
  Leaderboard,
  Match,
  SocketEvent,
} from "../src/shared/types.js";

const redisUrl = process.env.REDIS_TEST_URL || "redis://127.0.0.1:56379";
const name = `krikbuzz_redis_${randomBytes(6).toString("hex")}`;
const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
await admin.connect();
const url = new URL(process.env.DATABASE_URL!);
url.pathname = `/${name}`;
const database = new pg.Client({ connectionString: url.toString() });
const processes: ChildProcess[] = [];
const logs: string[] = ["", ""];
let stopping = false;
let redisStopped = false;
let delayModeration = false;
const observations: string[] = [];
const mock = createServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  const payload = JSON.parse(body);
  const instruction: string = payload.messages[0].content;
  const input = JSON.parse(payload.messages[1].content);
  let result: unknown = { intent: "score", scope: "innings" };
  if (instruction.includes("Moderate")) {
    if (delayModeration)
      await new Promise((resolve) => setTimeout(resolve, 250));
    result = { allow: !input.text.includes("blocked") };
  }
  if (input.deliveries) {
    result = { lines: input.deliveries.map((ball: {
      seq: number; batter: string; outcome: string; runs: string; extras: string;
    }) => {
      const clauses: Record<string, string> = {
        dot: `A dot ball to ${ball.batter}`,
        wicket: `${ball.batter} is dismissed`,
        wide: `Wide ball adds ${ball.extras}`,
        "no-ball": `${ball.batter} scores ${ball.runs} off a no-ball with ${ball.extras}`,
        runs: `${ball.batter} scores ${ball.runs}`,
      };
      return { seq: ball.seq, line: clauses[ball.outcome] + "." };
    }) };
  }
  if (instruction.includes("Arrange"))
    result = { order: ["score", "batter", "over"] };
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(result) } }],
    }),
  );
});
async function listenPort() {
  const reservation = createServer();
  await new Promise<void>((resolve) =>
    reservation.listen(0, "127.0.0.1", resolve),
  );
  const address = reservation.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  return address.port;
}
async function until(
  condition: () => boolean | Promise<boolean>,
  timeout = 15000,
) {
  const start = Date.now();
  while (!(await condition())) {
    assert(Date.now() - start < timeout, "Redis check timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
async function request(
  base: string,
  path: string,
  body?: unknown,
  token?: string,
) {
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
interface Observer {
  socket?: WebSocket;
  last: number;
  balls: Map<number, BallEvent>;
  messages: Map<string, ChatMessage>;
  leaderboard?: Leaderboard;
  errors: string[];
  ready: boolean;
}
const observers: Observer[] = [];
function observe(base: string, since: number) {
  const observer: Observer = {
    last: since,
    balls: new Map(),
    messages: new Map(),
    errors: [],
    ready: false,
  };
  observers.push(observer);
  function connect() {
    if (stopping) return;
    const ws = new WebSocket(
      `${base.replace("http", "ws")}/ws?matchId=demo&since=${observer.last}`,
    );
    observer.socket = ws;
    ws.on("error", () => {});
    ws.on("close", () => {
      observer.ready = false;
      if (!stopping) setTimeout(connect, 100);
    });
    ws.on("message", (data) => {
      const event = JSON.parse(data.toString()) as SocketEvent;
      if (event.type === "ball") {
        if (event.seq !== observer.last + 1)
          observer.errors.push(
            `Expected ${observer.last + 1}, got ${event.seq}`,
          );
        if (observer.balls.has(event.seq))
          observer.errors.push(`Duplicate ${event.seq}`);
        observer.last = event.seq;
        observer.balls.set(event.seq, event);
      }
      if (event.type === "chat") observer.messages.set(event.id, event);
      if (event.type === "history")
        event.messages.forEach((message) =>
          observer.messages.set(message.id, message),
        );
      if (event.type === "leaderboard") {
        observer.leaderboard = event;
        observer.ready = true;
      }
      if (event.type === "watermark" && event.seq > observer.last) ws.close();
    });
  }
  connect();
  return observer;
}
try {
  await mkdir("reports", { recursive: true });
  await admin.query(`CREATE DATABASE "${name}"`);
  const environment = {
    ...process.env,
    DATABASE_URL: url.toString(),
    REDIS_URL: redisUrl,
    REDIS_NAMESPACE: name,
  };
  const migrated = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/migrate.ts"],
    { env: environment, stdio: "inherit" },
  );
  assert.equal(migrated.status, 0);
  await database.connect();
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  const address = mock.address();
  assert(address && typeof address !== "string");
  const ports = [await listenPort(), await listenPort()];
  const bases = ports.map((port) => `http://127.0.0.1:${port}`);
  for (let index = 0; index < 2; index++) {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "src/server/index.ts"],
      {
        env: {
          ...environment,
          PORT: String(ports[index]),
          AI_PROVIDER: "custom",
          AI_BASE_URL: `http://127.0.0.1:${address.port}`,
          AI_API_KEY: "explicit-integration-stub",
          AI_MODEL: "integration-stub",
        },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    child.stdout!.on("data", (data) => {
      logs[index] += data.toString();
    });
    child.stderr!.on("data", (data) => {
      logs[index] += data.toString();
    });
    processes.push(child);
  }
  await until(async () => {
    const statuses = await Promise.all(
      bases.map((base) =>
        fetch(`${base}/api/health`)
          .then((response) => response.ok)
          .catch(() => false),
      ),
    );
    return statuses.every(Boolean);
  }, 30000);
  assert.equal(
    logs.filter((log) => log.includes("leadership acquired")).length,
    1,
  );
  observations.push(
    "Two app processes share PostgreSQL and Redis, with exactly one simulator/outbox leader.",
  );
  const match: Match = (await request(bases[0], "/matches")).data[0];
  const a = observe(bases[0], match.lastSeq);
  const b = observe(bases[1], match.lastSeq);
  await until(() => a.ready && b.ready);
  const signup = await request(bases[0], "/auth/signup", {
    email: "redis-fan@example.test",
    name: "Redis Fan",
    password: randomBytes(24).toString("hex"),
  });
  assert.equal(signup.status, 201);
  const token = signup.data.token;
  await database.query("UPDATE users SET role='admin' WHERE id=$1", [
    signup.data.user.id,
  ]);
  const target = (
    (await request(bases[0], "/matches")).data[0] as Match
  ).predictionTargets.find((item) => item.status === "open")!;
  assert(target);
  assert.equal(
    (
      await request(
        bases[1],
        "/matches/demo/predictions",
        { innings: target.innings, over: target.over, bucket: "6-10" },
        token,
      )
    ).status,
    201,
  );
  let settled = false;
  for (let attempt = 0; attempt < 40 && !settled; attempt++) {
    assert.equal(
      (await request(bases[attempt % 2], "/matches/demo/simulate", {}, token))
        .status,
      200,
    );
    const pick = (
      await request(bases[0], "/matches/demo/predictions", undefined, token)
    ).data.picks[0];
    settled = ["settled", "void"].includes(pick.status);
  }
  assert(settled, "Prediction must reach a result");
  const bound = ((await request(bases[0], "/matches")).data[0] as Match)
    .lastSeq;
  await until(
    () =>
      a.last >= bound &&
      b.last >= bound &&
      Boolean(a.leaderboard?.standings.length) &&
      Boolean(b.leaderboard?.standings.length),
  );
  assert.deepEqual(a.balls.get(bound)!.score, b.balls.get(bound)!.score);
  assert.deepEqual(a.leaderboard!.standings, b.leaderboard!.standings);
  observations.push(
    "Deliveries simulated through both nodes reach both sockets in order, and settled predictions produce identical standings.",
  );
  const message = await request(
    bases[1],
    "/matches/demo/chat",
    { text: "Shared chat reaches both instances." },
    token,
  );
  assert.equal(message.status, 201);
  await until(
    () => a.messages.has(message.data.id) && b.messages.has(message.data.id),
  );
  assert.equal(
    (
      await request(
        bases[0],
        "/matches/demo/chat",
        { text: "blocked message" },
        token,
      )
    ).status,
    422,
  );
  delayModeration = true;
  const rateResults = await Promise.all(
    Array.from({ length: 4 }, (_, index) =>
      request(
        bases[index % 2],
        "/matches/demo/chat",
        { text: `Concurrent shared attempt ${index}` },
        token,
      ),
    ),
  );
  assert.equal(rateResults.filter((result) => result.status === 201).length, 3);
  assert.equal(rateResults.filter((result) => result.status === 429).length, 1);
  delayModeration = false;
  const history = (await request(bases[0], "/matches/demo/chat")).data.messages;
  assert.equal(history.length, 4);
  assert(history.every((item: ChatMessage) => !item.text.includes("blocked")));
  observations.push(
    "Approved chat fans out across nodes. A shared atomic limiter allows five total moderation attempts across both processes, including a blocked attempt.",
  );
  // Redeliver an already published envelope to verify subscriber idempotency.
  const published = (
    await database.query(
      "SELECT id FROM event_outbox WHERE published_at IS NOT NULL ORDER BY id DESC LIMIT 1",
    )
  ).rows[0];
  await database.query(
    "UPDATE event_outbox SET published_at=NULL WHERE id=$1",
    [published.id],
  );
  await until(async () =>
    Boolean(
      (
        await database.query(
          "SELECT published_at FROM event_outbox WHERE id=$1",
          [published.id],
        )
      ).rows[0].published_at,
    ),
  );
  assert.deepEqual([...a.errors, ...b.errors], []);
  observations.push(
    "Repeating a published outbox envelope is deduplicated by subscribers.",
  );
  const container = process.env.REDIS_TEST_CONTAINER || "krikbuzz-redis-1";
  execFileSync("docker", ["stop", container], {
    stdio: "pipe",
    timeout: 30000,
    windowsHide: true,
  });
  redisStopped = true;
  for (let index = 0; index < 3; index++)
    assert.equal(
      (await request(bases[index % 2], "/matches/demo/simulate", {}, token))
        .status,
      200,
    );
  const recoveryBound = ((await request(bases[0], "/matches")).data[0] as Match)
    .lastSeq;
  const pending = (
    await database.query(
      "SELECT count(*)::int AS count FROM event_outbox WHERE published_at IS NULL",
    )
  ).rows[0].count;
  assert(pending > 0);
  assert.equal(
    (
      await request(
        bases[0],
        "/matches/demo/chat",
        { text: "Unmoderated during outage" },
        token,
      )
    ).status,
    503,
  );
  execFileSync("docker", ["start", container], {
    stdio: "pipe",
    timeout: 30000,
    windowsHide: true,
  });
  redisStopped = false;
  await until(
    () =>
      a.ready && b.ready && a.last >= recoveryBound && b.last >= recoveryBound,
    30000,
  );
  assert.deepEqual(
    a.balls.get(recoveryBound)!.score,
    b.balls.get(recoveryBound)!.score,
  );
  assert.deepEqual([...a.errors, ...b.errors], []);
  observations.push(
    `A Redis stop/start retains ${pending} pending outbox events. Both clients reconnect and converge through durable replay without gaps or duplicates.`,
  );
  const leader = logs.findIndex((log) => log.includes("leadership acquired"));
  const beforeFailover = (
    (await request(bases[1 - leader], "/matches")).data[0] as Match
  ).lastSeq;
  const exited = new Promise<void>((resolve) =>
    processes[leader].once("exit", () => resolve()),
  );
  processes[leader].kill();
  await exited;
  await until(() => logs[1 - leader].includes("leadership acquired"), 10000);
  await until(
    async () =>
      ((await request(bases[1 - leader], "/matches")).data[0] as Match)
        .lastSeq > beforeFailover,
    10000,
  );
  observations.push(
    "Stopping the elected app process transfers simulator and relay ownership to the surviving process.",
  );
  await until(
    async () =>
      (
        await database.query(
          "SELECT count(*)::int AS count FROM deliveries WHERE commentary IS NOT NULL",
        )
      ).rows[0].count > 0,
  );
  const report = {
    timestamp: new Date().toISOString(),
    passed: true,
    provider:
      "Explicit local HTTP test double, no hosted provider verification claimed",
    observations,
    sequenceErrors: [...a.errors, ...b.errors],
  };
  await writeFile("reports/redis.json", JSON.stringify(report, null, 2) + "\n");
  console.log(observations.join("\n"));
} catch (error) {
  console.error(
    logs
      .map((log, index) => `Instance ${index + 1}\n${log.slice(-6000)}`)
      .join("\n"),
  );
  throw error;
} finally {
  stopping = true;
  observers.forEach((observer) => observer.socket?.terminate());
  for (const child of processes) {
    if (child.exitCode !== null || child.signalCode !== null) continue;
    const exited = new Promise<void>((resolve) =>
      child.once("exit", () => resolve()),
    );
    child.kill();
    await exited;
  }
  if (redisStopped)
    execFileSync(
      "docker",
      ["start", process.env.REDIS_TEST_CONTAINER || "krikbuzz-redis-1"],
      { stdio: "pipe", timeout: 30000, windowsHide: true },
    );
  mock.closeAllConnections();
  await new Promise<void>((resolve) => mock.close(() => resolve()));
  await database.end();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.end();
}
