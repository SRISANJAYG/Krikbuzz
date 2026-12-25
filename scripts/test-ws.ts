import { parseArgs } from "node:util";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import type { BallEvent, Match, SocketEvent } from "../src/shared/types.js";

const { values } = parseArgs({
  options: {
    clients: { type: "string", default: "50" },
    url: { type: "string", default: "http://localhost:3001" },
    balls: { type: "string", default: "12" },
    output: { type: "string", default: "reports/ws-local.json" },
  },
});
const count = Number(values.clients);
const range = Number(values.balls);
assert(
  Number.isInteger(count) && count >= 2 && count <= 1000,
  "Use 2 to 1000 clients",
);
assert(Number.isInteger(range) && range >= 8, "Measure at least 8 deliveries");
const base = values.url!.replace(/\/$/, "");
const sameHost = ["localhost", "127.0.0.1", "[::1]"].includes(
  new URL(base).hostname,
);
assert(
  sameHost,
  "This timing method requires the server and clients on the same host. Hosted latency requires a verified clock method.",
);
const response = await fetch(`${base}/api/matches`);
assert(response.ok);
const initial = ((await response.json()) as Match[]).find(
  (match) => match.id === "demo",
)!;
interface Client {
  socket?: WebSocket;
  last: number;
  events: Map<number, BallEvent>;
  delays: number[];
  ready: boolean;
  errors: string[];
}
const clients: Client[] = Array.from({ length: count }, () => ({
  last: initial.lastSeq,
  events: new Map(),
  delays: [],
  ready: false,
  errors: [],
}));
const broadcasts = new Map<number, number>();
let sharedStart = Number.MAX_SAFE_INTEGER;
let end = Number.MAX_SAFE_INTEGER;
let reconnectStart = 0;
let catchupMs = 0;
function connect(client: Client) {
  const socket = new WebSocket(
    `${base.replace(/^http/, "ws")}/ws?matchId=demo&since=${client.last}`,
  );
  client.socket = socket;
  client.ready = false;
  socket.on("error", (error) => client.errors.push(error.message));
  socket.on("message", (data) => {
    const event = JSON.parse(data.toString()) as SocketEvent;
    if (event.type === "leaderboard") {
      client.ready = true;
      if (reconnectStart && !catchupMs && client === clients[0])
        catchupMs = Date.now() - reconnectStart;
    }
    if (event.type === "error") client.errors.push(event.message);
    if (event.type !== "ball") return;
    if (event.seq !== client.last + 1)
      client.errors.push(`Expected ${client.last + 1}, received ${event.seq}`);
    if (client.events.has(event.seq))
      client.errors.push(`Duplicate ${event.seq}`);
    client.last = event.seq;
    client.events.set(event.seq, event);
    if (event.broadcastMonotonicNs && event.seq > sharedStart && event.seq <= end) {
      const timestamp = BigInt(event.broadcastMonotonicNs);
      client.delays.push(Number(process.hrtime.bigint() - timestamp) / 1e6);
      broadcasts.set(event.seq, Number(timestamp) / 1e6);
    }
  });
}
async function until(condition: () => boolean) {
  const start = Date.now();
  while (!condition()) {
    assert(Date.now() - start < 90000, "Socket test timed out");
    assert(
      clients.every((client) => !client.errors.length),
      clients.flatMap((client) => client.errors).join("\n"),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
try {
  clients.forEach(connect);
  await until(() => clients.every((client) => client.ready));
  sharedStart = Math.max(...clients.map((client) => client.last));
  end = sharedStart + range;
  await until(() => clients.every((client) => client.last >= sharedStart + 3));
  clients[0].socket!.terminate();
  await until(() =>
    clients.slice(1).every((client) => client.last >= sharedStart + 6),
  );
  reconnectStart = Date.now();
  connect(clients[0]);
  await until(() =>
    clients.every((client) => client.ready && client.last >= end),
  );
  for (const client of clients) {
    assert.deepEqual(
      [...client.events.keys()].filter(
        (seq) => seq > sharedStart && seq <= end,
      ),
      Array.from({ length: range }, (_, index) => sharedStart + index + 1),
    );
    assert.deepEqual(
      client.events.get(end)!.score,
      clients[0].events.get(end)!.score,
    );
  }
  const delays = clients
    .flatMap((client) => client.delays)
    .sort((a, b) => a - b);
  assert(delays.length >= count * (range - 3), "Insufficient live samples");
  assert(delays[0] >= 0, "Negative latency invalidates the timing measurement");
  const times = [...broadcasts]
    .sort(([a], [b]) => a - b)
    .map(([, time]) => time);
  const cadence = times.slice(1).map((time, index) => time - times[index]);
  const percentile = (p: number) => delays[Math.ceil(delays.length * p) - 1];
  const report = {
    timestamp: new Date().toISOString(),
    environment: {
      host: os.hostname(),
      platform: os.platform(),
      node: process.version,
      cpu: os.cpus()[0]?.model,
      url: base,
    },
    method:
      "Server process.hrtime.bigint timestamp immediately before broadcast, subtracted from client process.hrtime.bigint receipt on the same Windows host. This shared monotonic clock avoids wall-clock corrections. Replayed events excluded from live latency.",
    clients: count,
    sharedRange: [sharedStart + 1, end],
    deliveriesPerClient: range,
    sampleCount: delays.length,
    latencyMs: {
      p50: percentile(0.5),
      p95: percentile(0.95),
      p99: percentile(0.99),
      max: delays.at(-1),
    },
    cadenceMs: {
      min: Math.min(...cadence),
      max: Math.max(...cadence),
      average: cadence.reduce((sum, value) => sum + value, 0) / cadence.length,
    },
    reconnectCatchupMs: catchupMs,
    gaps: 0,
    duplicates: 0,
    reorders: 0,
    passed: delays.at(-1)! < 1000 && Math.max(...cadence) <= 3000,
  };
  await mkdir("reports", { recursive: true });
  await writeFile(values.output!, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  assert(
    report.passed,
    "Live latency or simulator cadence exceeded the acceptance limit",
  );
} finally {
  clients.forEach((client) => client.socket?.terminate());
}
