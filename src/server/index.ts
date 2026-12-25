import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import express from "express";
import type { PoolClient } from "pg";
import { createApp } from "./app.js";
import { pool } from "./db.js";
import { attachSockets, publish, recoverSockets } from "./socket.js";
import { recordDelivery, randomOutcome } from "./engine.js";
import { AiService, startCommentary } from "./ai.js";
import { startSummaries } from "./summaries.js";
import { startRedis, startRelay } from "./redis.js";
import { providerConfig } from "./providers.js";
import { startArchives } from "./archives.js";

const stopRedis = await startRedis();
const ai = new AiService();
const selectedProvider = providerConfig();
console.log(
  `AI provider ${selectedProvider.name}, model ${selectedProvider.model || "unconfigured"}, key ${selectedProvider.apiKey ? "configured" : "missing"}`,
);
const deploymentStandby = process.env.DEPLOYMENT_STANDBY === "true";
const app = express();
app.use((request, response, next) => {
  // Render must accept the new container's health check before draining the old
  // one. Keep application requests retryable until its simulator lock transfers.
  if (deploymentStandby && !owner && request.path.startsWith("/api/") && request.path !== "/api/health") {
    response.setHeader("Retry-After", "1");
    response.status(503).json({ error: { code: "DEPLOYMENT_RECOVERING", message: "The match is reconnecting after an update. Please retry shortly." } });
    return;
  }
  next();
});
app.use(createApp(ai));
const clientDirectory = fileURLToPath(new URL("../../dist/", import.meta.url));
if (existsSync(clientDirectory)) {
  app.use(express.static(clientDirectory));
  app.get("/{*path}", (_request, response) =>
    response.sendFile(`${clientDirectory}/index.html`),
  );
}
const server = createServer(app);
const closeSockets = attachSockets(server);
let stopping = false;
let owner: PoolClient | undefined;
let electionTimer: NodeJS.Timeout;
let simulationTimer: NodeJS.Timeout;
let pendingTick: Promise<void> = Promise.resolve();
let pendingElection: Promise<void> = Promise.resolve();
let stopWorkers: (() => Promise<void>)[] = [];
const deliveryIntervalMs = 2600;

async function tick() {
  if (stopping || !owner) return;
  const started = performance.now();
  try {
    const { rows } = await pool.query("SELECT id FROM matches ORDER BY id");
    for (const row of rows) {
      if (stopping || !owner) break;
      await recordDelivery(row.id, randomOutcome(), publish);
    }
  } catch (error) {
    console.error("Simulator tick failed", (error as Error).message);
  }
  if (!stopping && owner)
    simulationTimer = setTimeout(() => {
      pendingTick = tick();
    }, Math.max(0, deliveryIntervalMs - (performance.now() - started)));
}
async function elect() {
  if (stopping || owner) return;
  const candidate = await pool.connect();
  try {
    const acquired = (
      await candidate.query("SELECT pg_try_advisory_lock(740020) AS acquired")
    ).rows[0].acquired;
    if (!acquired) {
      if (!process.env.REDIS_URL && !deploymentStandby)
        throw new Error(
          "Another server owns the simulator. Configure REDIS_URL for multiple instances.",
        );
      candidate.release();
      if (!process.env.REDIS_URL) recoverSockets();
      electionTimer = setTimeout(() => {
        pendingElection = elect().catch(fatal);
      }, 1000);
      return;
    }
    owner = candidate;
    if (deploymentStandby) recoverSockets();
    candidate.on("error", (error) => {
      console.error("Simulator ownership lost", error.message);
      void shutdown();
    });
    stopWorkers = [startCommentary(ai, publish), startSummaries(ai, publish)];
    if (process.env.ARCHIVE_OLD_FIXTURES === "true") stopWorkers.push(startArchives());
    if (process.env.REDIS_URL) stopWorkers.push(startRelay());
    simulationTimer = setTimeout(() => {
      pendingTick = tick();
    }, deliveryIntervalMs);
    console.log("Simulator and outbox leadership acquired");
  } catch (error) {
    if (owner !== candidate) candidate.release();
    throw error;
  }
}
function fatal(error: unknown) {
  console.error((error as Error).message);
  process.exitCode = 1;
  void shutdown();
}
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearTimeout(electionTimer);
  clearTimeout(simulationTimer);
  await closeSockets();
  server.closeIdleConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await pendingElection.catch(() => {});
  await pendingTick;
  await Promise.all(stopWorkers.map((stop) => stop()));
  if (owner) {
    await owner.query("SELECT pg_advisory_unlock(740020)").catch(() => {});
    owner.release();
    owner = undefined;
  }
  await stopRedis();
  await pool.end();
  console.log(`Commentary/Ask/summary fallbacks used: ${ai.fallbackCount}`);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
await elect();
server.listen(Number(process.env.PORT || 3001), () =>
  console.log(`Krikbuzz API listening on port ${process.env.PORT || 3001}`),
);
