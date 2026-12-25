import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { WebSocket } from "ws";
import { pool } from "../src/server/db.js";
import { createApp } from "../src/server/app.js";
import { AiService, startCommentary, type Provider } from "../src/server/ai.js";
import {
  recordDelivery,
  placePick,
  type Outcome,
} from "../src/server/engine.js";
import { balls, matchState, leaderboard } from "../src/server/store.js";
import { attachSockets, publish } from "../src/server/socket.js";
import { generateSummary } from "../src/server/summaries.js";
import type { BallEvent, SocketEvent, User } from "../src/shared/types.js";

let mode = "allow";
const provider: Provider = async (instruction, input) => {
  if (mode === "error") throw new Error("Provider unavailable");
  if (mode === "invalid") return { malformed: true };
  if (mode === "stall")
    await new Promise((resolve) => setTimeout(resolve, 200));
  if (instruction.includes("Moderate")) return { allow: mode !== "block" };
  if (instruction.includes("Arrange"))
    return { order: ["score", "batter", "over"] };
  if (instruction.includes("Choose")) return { style: "lively" };
  const question = (input as { question: string }).question;
  return {
    intent: question.includes("fixture") ? "top-scorer" : "unsupported",
    scope: question.includes("fixture") ? "fixture" : "innings",
  };
};
const ai = new AiService(provider);
const server = createServer(createApp(ai));
let pauseAt = "";
let paused = false;
let resume = () => {};
const closeSockets = attachSockets(server, async (stage) => {
  if (pauseAt !== stage) return;
  paused = true;
  await new Promise<void>((resolve) => {
    resume = resolve;
  });
  paused = false;
  pauseAt = "";
});
let base = "";
let user: User;
let token = "";
const dot: Outcome = { batterRuns: 0, extraType: null, wicket: false };
const one: Outcome = { batterRuns: 1, extraType: null, wicket: false };
const wide: Outcome = { batterRuns: 0, extraType: "wide", wicket: false };
async function request(path: string, body?: unknown, bearer?: string) {
  const response = await fetch(`${base}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}
async function fixture(id: string) {
  const source = (await pool.query("SELECT * FROM matches WHERE id='demo'"))
    .rows[0];
  await pool.query(
    "INSERT INTO matches (id,title,teams,rosters) VALUES ($1,$2,$3,$4)",
    [
      id,
      "Test exhibition",
      JSON.stringify(source.teams),
      JSON.stringify(source.rosters),
    ],
  );
  for (let team = 0; team < 2; team++) {
    await pool.query(
      "INSERT INTO innings (match_id,id,fixture,batting_team,status,batters) VALUES ($1,$2,1,$3,$4,$5)",
      [
        id,
        team + 1,
        team,
        team ? "pending" : "active",
        JSON.stringify(
          source.rosters[team].map((name: string) => ({
            name,
            runs: 0,
            balls: 0,
          })),
        ),
      ],
    );
    await pool.query("INSERT INTO prediction_targets VALUES ($1,$2,1,'open')", [
      id,
      team + 1,
    ]);
  }
}
const deliver = (id: string, outcome = dot) =>
  recordDelivery(id, outcome, publish);
async function waitFor(
  condition: () => boolean | Promise<boolean>,
  timeout = 5000,
) {
  const start = Date.now();
  while (!(await condition())) {
    if (Date.now() - start > timeout) throw new Error("Condition timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
function socket(id: string, since: number) {
  const events: SocketEvent[] = [];
  const ws = new WebSocket(
    base.replace("http", "ws") + `/ws?matchId=${id}&since=${since}`,
  );
  ws.on("message", (data) => events.push(JSON.parse(data.toString())));
  return { ws, events };
}
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});
after(async () => {
  await closeSockets();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pool.end();
});
test("public contract, validation, signup, login, expiry, and roles", async () => {
  assert.deepEqual((await request("/health")).data, { status: "ok" });
  assert.equal((await request("/matches")).data[0].id, "demo");
  assert.equal((await request("/matches/demo/balls?since=-1")).status, 400);
  assert.equal((await request("/matches/missing/balls")).status, 404);
  const signup = await request("/auth/signup", {
    email: "Fan@Example.test",
    password: "safe-test-password",
    name: "Test Fan",
    role: "admin",
  });
  assert.equal(signup.status, 201);
  user = signup.data.user;
  token = signup.data.token;
  assert.equal(user.role, "fan");
  assert.equal(user.email, "fan@example.test");
  assert.equal(
    (
      await request("/auth/signup", {
        email: user.email,
        password: "safe-test-password",
        name: "Other Fan",
      })
    ).status,
    409,
  );
  assert.equal(
    (await request("/auth/login", { email: user.email, password: "wrong" }))
      .status,
    401,
  );
  assert.equal(
    (
      await request("/auth/login", {
        email: user.email,
        password: "safe-test-password",
      })
    ).status,
    200,
  );
  assert.equal((await request("/matches/demo/simulate", {})).status, 401);
  assert.equal(
    (await request("/matches/demo/simulate", {}, token)).status,
    403,
  );
  const expired = jwt.sign({}, process.env.JWT_SECRET!, {
    subject: user.id,
    issuer: "krikbuzz",
    expiresIn: -1,
  });
  assert.equal((await request("/me", undefined, expired)).status, 401);
  await pool.query("UPDATE users SET role='admin' WHERE id=$1", [user.id]);
  assert.equal(
    (await request("/matches/demo/simulate", {}, token)).status,
    200,
  );
  await pool.query("UPDATE users SET role='fan' WHERE id=$1", [user.id]);
});
test("extras, locking on a wide, exact settlement, and saved picks", async () => {
  await fixture("scoring");
  const pick = await request(
    "/matches/scoring/predictions",
    { innings: 1, over: 1, bucket: "6-10" },
    token,
  );
  assert.equal(pick.status, 201);
  assert.equal(
    (
      await request(
        "/matches/scoring/predictions",
        { innings: 1, over: 1, bucket: "0-5" },
        token,
      )
    ).status,
    409,
  );
  const first = await deliver("scoring", wide);
  assert.equal(first.score.runs, 1);
  assert.equal(first.score.legalBalls, 0);
  assert.equal(
    (
      await request(
        "/matches/scoring/predictions",
        { innings: 1, over: 1, bucket: "0-5" },
        token,
      )
    ).status,
    409,
  );
  const noBall = await deliver("scoring", {
    batterRuns: 4,
    extraType: "no-ball",
    wicket: false,
  });
  assert.equal(noBall.score.runs, 6);
  assert.equal(noBall.score.batters[0].runs, 4);
  assert.equal(noBall.score.legalBalls, 0);
  for (let i = 0; i < 6; i++) await deliver("scoring");
  const saved = (
    await request("/matches/scoring/predictions", undefined, token)
  ).data.picks[0];
  assert.equal(saved.status, "settled");
  assert.equal(saved.points, 10);
  assert.equal((await leaderboard("scoring")).standings[0].points, 10);
  await deliver("scoring");
  assert.equal((await leaderboard("scoring")).standings[0].points, 10);
  assert.equal(
    (await request("/matches/scoring/balls?since=2")).data.balls[0].seq,
    3,
  );
});
test("pick and first delivery race follows commit order", async () => {
  await fixture("race");
  const [pick] = await Promise.allSettled([
    placePick("race", user.id, 1, 1, "0-5"),
    deliver("race", wide),
  ]);
  const count = (
    await pool.query(
      "SELECT count(*)::int AS count FROM predictions WHERE match_id='race'",
    )
  ).rows[0].count;
  assert.equal(count, pick.status === "fulfilled" ? 1 : 0);
  assert.equal(
    (await matchState("race")).predictionTargets.find(
      (target) => target.innings === 1 && target.over === 1,
    )?.status,
    "locked",
  );
});

test("live scorecard details and old replay snapshots use facts at each delivery", async () => {
  await fixture("scorecard");
  const first = await deliver("scorecard", { ...dot, batterRuns: 4 });
  assert.equal(first.score.details?.boundaries["A. Rao"].fours, 1);
  assert.deepEqual(first.score.details?.partnership, { runs: 4, balls: 1 });
  assert.equal(first.score.details?.bowler.runs, 4);
  await deliver("scorecard", { ...dot, wicket: true });
  const third = await deliver("scorecard", { ...dot, batterRuns: 6 });
  assert.equal(third.score.details?.bowler.wickets, 1);
  assert.deepEqual(third.score.details?.partnership, { runs: 6, balls: 1 });
  assert.equal(third.score.details?.lastWicket?.runs, 4);
  assert.deepEqual(third.score, await matchState("scorecard"));
  await pool.query("UPDATE deliveries SET snapshot=snapshot-'details' WHERE match_id='scorecard' AND seq<=2");
  const replay = await balls("scorecard", 0);
  assert.deepEqual(replay[0].score, first.score);
  assert.equal(replay[0].score.details?.lastWicket, null);
  assert.equal(replay[1].score.details?.bowler.runs, 4);
  assert.deepEqual(replay[2].score, third.score);
});
test("partial overs void picks, chase and fixture rollover preserve monotonic sequences", async () => {
  await fixture("innings");
  await placePick("innings", user.id, 1, 1, "0-5");
  await placePick("innings", user.id, 2, 1, "0-5");
  for (let i = 0; i < 6; i++)
    await deliver("innings", { ...dot, wicket: true });
  await placePick("innings", user.id, 1, 2, "0-5");
  for (let i = 0; i < 4; i++)
    await deliver("innings", { ...dot, wicket: true });
  assert.equal((await matchState("innings")).wickets, 10);
  assert.equal((await matchState("innings")).completed, true);
  assert.equal(
    (
      await request("/matches/innings/predictions", undefined, token)
    ).data.picks.find(
      (pick: { innings: number; over: number }) =>
        pick.innings === 1 && pick.over === 2,
    ).status,
    "void",
  );
  const chase = await deliver("innings", one);
  assert.equal(chase.innings, 2);
  assert.equal(chase.score.completed, true);
  assert.match(chase.score.result!, /win by 10 wickets/);
  const next = await deliver("innings");
  assert.equal(next.seq, 12);
  assert.equal(next.score.fixture, 2);
  assert.equal(next.innings, 3);
  assert.equal((await balls("innings", 0)).length, 12);
});
test("sixth legal ball ending an innings settles and run rate stays correct", async () => {
  await fixture("final-over");
  for (let i = 0; i < 18; i++) await deliver("final-over", one);
  await placePick("final-over", user.id, 1, 4, "6-10");
  for (let i = 0; i < 6; i++) await deliver("final-over", one);
  const state = await matchState("final-over");
  assert.equal(state.runs, 24);
  assert.equal(state.legalBalls, 24);
  assert.equal(state.completed, true);
  assert.equal((await leaderboard("final-over")).standings[0].points, 10);
  mode = "error";
  assert.match(await ai.ask("final-over", "What is the run rate?"), /6\.00/);
  mode = "allow";
});
test("replay joins concurrent live commits and reconnect catches every ball once", async () => {
  await fixture("replay");
  for (let i = 0; i < 8; i++) await deliver("replay", one);
  const first = socket("replay", 0);
  try {
    const commits = Array.from({ length: 12 }, () => deliver("replay", one));
    await Promise.all(commits);
    await waitFor(
      () => first.events.filter((event) => event.type === "ball").length === 20,
    );
    assert.deepEqual(
      first.events
        .filter((event) => event.type === "ball")
        .map((event) => event.seq),
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
  } finally {
    first.ws.terminate();
  }
  for (let i = 0; i < 4; i++) await deliver("replay");
  const resumed = socket("replay", 20);
  try {
    await waitFor(
      () =>
        resumed.events.filter((event) => event.type === "ball").length === 4,
    );
    const received = resumed.events.filter(
      (event): event is BallEvent => event.type === "ball",
    );
    assert.deepEqual(
      received.map((event) => event.seq),
      [21, 22, 23, 24],
    );
    assert.deepEqual(received.at(-1)!.score, await matchState("replay"));
  } finally {
    resumed.ws.terminate();
  }
});
test("replay covers commits forced before cutoff and during catch-up", async () => {
  for (const stage of ["registered", "cutoff"]) {
    const id = `forced-${stage}`;
    await fixture(id);
    await deliver(id);
    pauseAt = stage;
    const client = socket(id, 0);
    try {
      await waitFor(() => paused);
      await deliver(id, one);
      resume();
      await waitFor(
        () =>
          client.events.filter((event) => event.type === "ball").length === 2,
      );
      assert.deepEqual(
        client.events
          .filter((event) => event.type === "ball")
          .map((event) => event.seq),
        [1, 2],
      );
    } finally {
      resume();
      client.ws.terminate();
    }
  }
});
test("moderation allow, block, invalid output and outages keep rejected chat private", async () => {
  mode = "allow";
  assert.equal(
    (await request("/matches/demo/chat", { text: "Great shot!" }, token))
      .status,
    201,
  );
  mode = "block";
  assert.equal(
    (await request("/matches/demo/chat", { text: "blocked text" }, token))
      .status,
    422,
  );
  mode = "invalid";
  assert.equal(
    (await request("/matches/demo/chat", { text: "invalid response" }, token))
      .status,
    503,
  );
  mode = "error";
  assert.equal(
    (await request("/matches/demo/chat", { text: "provider outage" }, token))
      .status,
    503,
  );
  assert.equal(
    (await request("/matches/demo/chat", { text: "fifth attempt" }, token))
      .status,
    503,
  );
  assert.equal(
    (await request("/matches/demo/chat", { text: "sixth attempt" }, token))
      .status,
    429,
  );
  const history = (await request("/matches/demo/chat")).data.messages;
  assert.equal(history.length, 1);
  assert.equal(history[0].text, "Great shot!");
  mode = "allow";
});
test("concurrent chat attempts reserve slots before a stalled provider", async () => {
  const id = randomUUID();
  await pool.query(
    "INSERT INTO users VALUES ($1,'limit@example.test','Limit Fan','unused','fan',now())",
    [id],
  );
  const bearer = jwt.sign({}, process.env.JWT_SECRET!, {
    subject: id,
    issuer: "krikbuzz",
    expiresIn: "1h",
  });
  mode = "stall";
  const pending = Array.from({ length: 6 }, (_, index) =>
    request("/matches/demo/chat", { text: `message ${index}` }, bearer),
  );
  const start = Date.now();
  await deliver("demo");
  assert(Date.now() - start < 200);
  const results = await Promise.all(pending);
  assert.equal(results.filter((result) => result.status === 201).length, 5);
  assert.equal(results.filter((result) => result.status === 429).length, 1);
  mode = "allow";
});
test("Ask uses stored credited runs, scopes, ties, and unavailable data", async () => {
  await fixture("ask");
  mode = "error";
  assert.match(await ai.ask("ask", "Who is the top scorer?"), /no deliveries/);
  assert.match(await ai.ask("ask", "What is the run rate?"), /unavailable/);
  await deliver("ask", { batterRuns: 4, extraType: "no-ball", wicket: false });
  assert.match(
    await ai.ask("ask", "Who is the top scorer?"),
    /A\. Rao.*4 runs/,
  );
  await deliver("ask", one);
  await deliver("ask", { ...dot, batterRuns: 5 });
  assert.match(
    await ai.ask("ask", "Who is the top scorer?"),
    /A\. Rao and K\. Shah.*5 runs each/,
  );
  assert.match(await ai.ask("ask", "Who won yesterday?"), /visible innings/);
  assert.match(
    await ai.ask("ask", "Tell me a player biography"),
    /I can answer/,
  );
  assert.match(
    await ai.ask("ask", "What happened recently?"),
    /#1.*5 runs \(no-ball\)/,
  );
  mode = "allow";
  assert.match(
    await ai.ask("ask", "Top scorer across this fixture"),
    /fixture 1/,
  );
});
test("commentary worker recovers pending rows and persists factual fallback", async () => {
  mode = "invalid";
  const stop = startCommentary(ai, publish);
  try {
    await waitFor(async () =>
      Boolean(
        (
          await pool.query(
            "SELECT commentary FROM deliveries WHERE match_id='demo' AND seq=1",
          )
        ).rows[0].commentary,
      ),
    );
  } finally {
    await stop();
  }
  const saved = (
    await pool.query(
      "SELECT commentary FROM deliveries WHERE commentary IS NOT NULL",
    )
  ).rows;
  assert(saved.length > 0);
  assert(saved.every((row) => typeof row.commentary === "string"));
  mode = "allow";
});
test("innings summaries preserve tied leaders, tied overs, and persisted facts", async () => {
  mode = "allow";
  const summary = await generateSummary("final-over", 1, ai);
  assert(summary);
  assert.equal(summary.highlights.length, 3);
  assert.equal(summary.source, "hosted");
  assert.equal(summary.runs, 24);
  assert.match(summary.highlights[0], /24\/0.*4\.0/);
  assert.match(summary.highlights[1], /A\. Rao and K\. Shah.*12 runs each/);
  assert.match(summary.highlights[2], /1 and 2 and 3 and 4.*6 runs each/);
  mode = "error";
  assert.deepEqual(await generateSummary("final-over", 1, ai), summary);
  const response = await request("/matches/final-over/summaries");
  assert.deepEqual(response.data.summaries[0], summary);
  assert.equal(await generateSummary("scoring", 1, ai), null);
});
test("summary fallback names unfinished overs and handles scoreless innings", async () => {
  mode = "invalid";
  const summary = await generateSummary("innings", 1, ai);
  assert(summary);
  assert.equal(summary.source, "fallback");
  assert.equal(summary.highlights[1], "No batter scored a run.");
  assert.match(summary.highlights[2], /2 \(unfinished\)/);
  mode = "allow";
});
test("outbox events commit atomically and a failed enqueue rolls back the delivery", async () => {
  await fixture("outbox");
  const original = process.env.REDIS_URL;
  process.env.REDIS_URL = "redis://unused-in-this-transaction-check";
  try {
    await deliver("outbox", one);
    const events = (
      await pool.query(
        "SELECT event FROM event_outbox WHERE match_id='outbox' ORDER BY id",
      )
    ).rows;
    assert.equal(events.length, 1);
    assert.equal(events[0].event.seq, 1);
    await pool.query(
      "ALTER TABLE event_outbox ADD CONSTRAINT reject_test_event CHECK (false) NOT VALID",
    );
    try {
      await assert.rejects(deliver("outbox", one));
    } finally {
      await pool.query(
        "ALTER TABLE event_outbox DROP CONSTRAINT reject_test_event",
      );
    }
    assert.equal((await matchState("outbox")).lastSeq, 1);
    assert.equal((await matchState("outbox")).runs, 1);
    assert.equal((await deliver("outbox", one)).seq, 2);
  } finally {
    if (original === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = original;
  }
});
