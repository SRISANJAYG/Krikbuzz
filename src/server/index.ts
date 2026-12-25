import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import express from "express";
import { createApp } from "./app.js";
import { pool } from "./db.js";
import { attachSockets, publish } from "./socket.js";
import { recordDelivery, randomOutcome } from "./engine.js";
import { AiService, startCommentary } from "./ai.js";

const leader = await pool.connect();
const acquired = (
  await leader.query("SELECT pg_try_advisory_lock(740020) AS acquired")
).rows[0].acquired;
if (!acquired) {
  leader.release();
  await pool.end();
  throw new Error(
    "Another Krikbuzz server owns the simulator. Run one server per database.",
  );
}
const ai = new AiService();
const app = createApp(ai);

const clientDirectory = fileURLToPath(new URL("../../dist/", import.meta.url));
if (existsSync(clientDirectory)) {
  app.use(express.static(clientDirectory));
  app.get("/{*path}", (_request, response) =>
    response.sendFile(`${clientDirectory}/index.html`),
  );
}
const server = createServer(app);
const closeSockets = attachSockets(server);
const stopCommentary = startCommentary(ai, publish);
let timer: NodeJS.Timeout;
let pendingTick: Promise<void> = Promise.resolve();
async function tick() {
  try {
    const { rows } = await pool.query("SELECT id FROM matches ORDER BY id");
    for (const row of rows)
      await recordDelivery(row.id, randomOutcome(), publish);
  } catch (error) {
    console.error("Simulator tick failed", (error as Error).message);
  }
  if (!stopping)
    timer = setTimeout(() => {
      pendingTick = tick();
    }, 2000);
}
server.listen(Number(process.env.PORT || 3001), () =>
  console.log(`Krikbuzz API listening on port ${process.env.PORT || 3001}`),
);
let stopping = false;
timer = setTimeout(() => {
  pendingTick = tick();
}, 2000);
leader.on("error", (error) => {
  console.error("Simulator ownership connection failed", error.message);
  void shutdown();
});
async function shutdown() {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  await closeSockets();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  server.closeIdleConnections();
  await pendingTick;
  await stopCommentary();
  await leader.query("SELECT pg_advisory_unlock(740020)").catch(() => {});
  leader.release();
  await pool.end();
  console.log(`Commentary/Ask fallbacks used: ${ai.fallbackCount}`);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
