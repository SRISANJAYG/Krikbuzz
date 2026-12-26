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
import { archiveCompletedFixture } from "../src/server/archives.js";
import type { BallEvent, SocketEvent, User } from "../src/shared/types.js";

let mode = "allow";
let moderationGate: Promise<void> | undefined;
let waitingModerations = 0;
const provider: Provider = async (instruction, input) => {
  if (mode === "error") throw new Error("Provider unavailable");
  if (mode === "invalid") return { malformed: true };
  if (instruction.includes("Moderate")) {
    if (moderationGate) {
      waitingModerations++;
      await moderationGate;
    }
    return { allow: mode !== "block" };
  }
  if (instruction.includes("Arrange"))
    return { order: ["score", "batter", "over"] };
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
test("five stalled moderations do not block committed delivery publication", { timeout: 20000 }, async () => {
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
  await fixture("chat-stall");
  const client = socket("chat-stall", 0);
  let releaseModeration = () => {};
  moderationGate = new Promise<void>((resolve) => { releaseModeration = resolve; });
  waitingModerations = 0;
  const pending = Array.from({ length: 6 }, (_, index) =>
    request("/matches/chat-stall/chat", { text: `message ${index}` }, bearer),
  );
  try {
    await waitFor(() => waitingModerations === 5);
    await waitFor(() => client.events.some((event) => event.type === "leaderboard"));
    const ball = await deliver("chat-stall");
    await waitFor(() => client.events.some((event) => event.type === "ball" && event.seq === ball.seq));
    assert.equal((await balls("chat-stall", 0))[0].seq, ball.seq);
    assert.deepEqual((await request("/matches/chat-stall/chat")).data.messages, []);
  } finally {
    moderationGate = undefined;
    releaseModeration();
    client.ws.terminate();
  }
  const results = await Promise.all(pending);
  assert.equal(results.filter((result) => result.status === 201).length, 5);
  assert.equal(results.filter((result) => result.status === 429).length, 1);
});
test("opening bets are available before the first ball across two fixture boundaries", async () => {
  await fixture("opening-picks");
  const id = "opening-picks";
  let seq = 0;
  const next = async (outcome: Outcome) => {
    const event = await deliver(id, outcome);
    assert.equal(event.seq, ++seq);
    return event;
  };
  for (let fixtureNumber = 1; fixtureNumber <= 3; fixtureNumber++) {
    const innings = fixtureNumber * 2 - 1;
    const first = await next(fixtureNumber === 1 ? dot : wide);
    assert.equal(first.innings, innings);
    assert.equal(first.score.fixture, fixtureNumber);
    assert(first.score.predictionTargets.some((target) =>
      target.innings === innings && target.over === 1 && target.status === "locked"));
    assert.equal((await request(`/matches/${id}/predictions`, {
      innings, over: 1, bucket: "0-5",
    }, token)).status, 409);
    if (fixtureNumber !== 1) {
      for (let ball = 0; ball < 6; ball++) await next(dot);
      const history = (await request(`/matches/${id}/predictions`, undefined, token)).data.picks;
      assert.equal(history.find((pick: { innings: number }) => pick.innings === innings).points, 10);
    }
    if (fixtureNumber === 3) break;
    const future = first.score.predictionTargets.find((target) =>
      target.fixture === fixtureNumber + 1 && target.battingTeam === 0 && target.over === 1);
    assert(future && future.status === "open");
    assert.equal(future.innings, innings + 2);
    assert.equal((await request(`/matches/${id}/predictions`, {
      innings: future.innings, over: 1, bucket: "0-5",
    }, token)).status, 201);
    for (let ball = 0; ball < 10; ball++) await next({ ...dot, wicket: true });
    const chase = await next({ ...dot, batterRuns: 6 });
    assert(chase.score.completed && chase.innings === innings + 1);
    assert(chase.score.predictionTargets.some((target) =>
      target.innings === future.innings && target.status === "open"));
  }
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
test("Ask keeps its fixture and delivery cutoff while a slow answer crosses rollover", async () => {
  const id = "ask-rollover";
  await fixture(id);
  for (let ball = 0; ball < 10; ball++) await deliver(id, { ...dot, wicket: true });
  const chase = await deliver(id, one);
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let entered = false;
  const slow = new AiService(async () => {
    entered = true;
    await gate;
    return { intent: "top-scorer", scope: "fixture" };
  });
  const asking = slow.ask(id, "Top scorer in this fixture?");
  try {
    await waitFor(() => entered);
    const newFixture = await deliver(id, { ...dot, batterRuns: 6 });
    assert.equal(newFixture.score.fixture, 2);
  } finally {
    release();
  }
  const answer = await asking;
  assert.match(answer, new RegExp(`ball #${chase.seq}, in fixture 1`));
  assert.match(answer, /I\. Khan is the top scorer with 1 runs/);
  assert(!answer.includes("6 runs"));
});
test("commentary worker recovers pending rows and persists factual fallback", async () => {
  mode = "invalid";
  const stop = startCommentary(ai, publish, { batchSize: 10, maxWaitMs: 0 });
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
      "SELECT commentary,commentary_source FROM deliveries WHERE commentary IS NOT NULL",
    )
  ).rows;
  assert(saved.length > 0);
  assert(saved.every((row) => typeof row.commentary === "string" && row.commentary_source === "fallback"));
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

test("lossless completed-fixture archives preserve bounded and full replay", async () => {
  await fixture("archive");
  mode = "error";
  for (let index = 0; index < 5; index++) {
    for (let ball = 0; ball < 24; ball++) await deliver("archive", { batterRuns: 0, extraType: null, wicket: false });
    await deliver("archive", one);
  }
  await pool.query("UPDATE deliveries SET commentary='Stored commentary',commentary_source='fallback' WHERE match_id='archive'");
  const innings = (await pool.query("SELECT id FROM innings WHERE match_id='archive' AND status='completed' ORDER BY id")).rows;
  for (const row of innings) await generateSummary("archive", row.id, ai);
  const before = await balls("archive", 0);
  const state = await matchState("archive");
  const archived = await archiveCompletedFixture("archive");
  assert(archived && archived.deliveries === 25);
  assert(archived.compressedBytes < archived.rawBytes / 5);
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM deliveries WHERE match_id='archive' AND seq<=25")).rows[0].n, 0);
  assert.deepEqual(await balls("archive", 0), before);
  assert.deepEqual(await balls("archive", 18, 31, 8), before.filter(b => b.seq > 18 && b.seq <= 31).slice(0, 8));
  assert.deepEqual(await matchState("archive"), state);
  assert(await archiveCompletedFixture("archive"));
  assert.deepEqual(await balls("archive", 0), before);
  const original = (await pool.query("SELECT sha256 FROM delivery_archives WHERE match_id='archive' AND fixture=1")).rows[0].sha256;
  await pool.query("UPDATE delivery_archives SET sha256='corrupt' WHERE match_id='archive' AND fixture=1");
  await assert.rejects(balls("archive", 0), /integrity check failed/);
  await pool.query("UPDATE delivery_archives SET sha256=$1 WHERE match_id='archive' AND fixture=1", [original]);
  mode = "allow";
});

test("scoring frame cache reloads after a second writer commits", async () => {
  await fixture("frame-cache");
  const replica = await import(new URL("../src/server/engine.ts?replica", import.meta.url).href) as typeof import("../src/server/engine.js");
  assert.notEqual(replica.recordDelivery, recordDelivery);
  await deliver("frame-cache", one);
  await replica.recordDelivery("frame-cache", { batterRuns: 4, extraType: null, wicket: false }, publish);
  const event = await deliver("frame-cache", one);
  const persisted = await matchState("frame-cache");
  assert.equal(event.score.runs, 6);
  assert.equal(event.seq, 3);
  assert.deepEqual(event.score, persisted);
  assert.equal(persisted.batters.reduce((sum, batter) => sum + batter.runs, 0), 6);
});
