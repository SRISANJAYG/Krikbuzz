import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "node:http";
import { z } from "zod";
import { balls, matchState, chatHistory, leaderboard } from "./store.js";
import { pool } from "./db.js";
import type { SocketEvent } from "../shared/types.js";

type Subscriber = (event: SocketEvent) => void;
const subscribers = new Map<string, Set<Subscriber>>();
const resetters = new Set<() => void>();
export function publish(id: string, event: SocketEvent) {
  if (process.env.REDIS_URL && event.type !== "watermark") return;
  deliverLocal(id, event);
}
export function deliverLocal(id: string, event: SocketEvent) {
  for (const subscriber of subscribers.get(id) || []) subscriber(event);
}
export function recoverSockets() {
  for (const reset of resetters) reset();
}
export function cursor(value: unknown) {
  return z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER))
    .parse(value ?? "0");
}
export function attachSockets(
  server: Server,
  checkpoint: (
    stage: "registered" | "cutoff",
  ) => Promise<void> = async () => {},
) {
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: 1024,
    perMessageDeflate: false,
  });
  const alive = new WeakMap<WebSocket, boolean>();
  const reset = () => {
    for (const socket of wss.clients)
      socket.close(1012, "Recovering shared event stream");
  };
  resetters.add(reset);
  wss.on("connection", async (socket, request) => {
    alive.set(socket, true);
    socket.on("pong", () => alive.set(socket, true));
    socket.on("error", () => socket.terminate());
    const url = new URL(request.url!, "http://localhost");
    const id = url.searchParams.get("matchId") || "";
    let replaying = true;
    let buffer: SocketEvent[] = [];
    let lastSent = 0;
    const send = (event: SocketEvent) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (socket.bufferedAmount > 1024 * 1024) {
        socket.close(1013, "Reconnect for replay");
        return;
      }
      socket.send(JSON.stringify(event));
    };
    const deliver = (event: SocketEvent) => {
      if (event.type === "ball") {
        if (event.seq <= lastSent) return;
        if (event.seq !== lastSent + 1) {
          socket.close(1013, "Sequence gap. Reconnect.");
          return;
        }
        lastSent = event.seq;
      }
      send(event);
    };
    const receive: Subscriber = (event) => {
      if (replaying) {
        if (buffer.length >= 2000) socket.close(1013, "Replay buffer full");
        else buffer.push(event);
      } else deliver(event);
    };
    if (!subscribers.has(id)) subscribers.set(id, new Set());
    subscribers.get(id)!.add(receive);
    socket.on("close", () => {
      subscribers.get(id)?.delete(receive);
      if (!subscribers.get(id)?.size) subscribers.delete(id);
      buffer = [];
    });
    try {
      lastSent = cursor(url.searchParams.get("since") ?? "0");
      await checkpoint("registered");
      const cutoff = (await matchState(id)).lastSeq;
      await checkpoint("cutoff");
      if (lastSent > cutoff)
        throw new Error(
          "Cursor is ahead of this match. Clear the saved match and reload.",
        );
      while (lastSent < cutoff && socket.readyState === WebSocket.OPEN) {
        const batch = await balls(id, lastSent, cutoff, 100);
        if (!batch.length) throw new Error("Replay history is incomplete.");
        for (const ball of batch) deliver(ball);
        // Yield to network backpressure between bounded replay batches.
        const drainDeadline = Date.now() + 5000;
        while (
          socket.bufferedAmount > 256 * 1024 &&
          socket.readyState === WebSocket.OPEN
        ) {
          if (Date.now() >= drainDeadline) {
            socket.terminate();
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
      }
      send({ type: "history", messages: await chatHistory(id) });
      send(await leaderboard(id));
      for (const event of buffer) deliver(event);
      buffer = [];
      replaying = false;
    } catch (error) {
      send({
        type: "error",
        message:
          error instanceof Error ? error.message : "Unable to open match.",
      });
      socket.close(1008, "Invalid match or cursor");
    }
  });
  let checking = false;
  const heartbeat = setInterval(async () => {
    for (const socket of wss.clients) {
      if (!alive.get(socket)) socket.terminate();
      else {
        alive.set(socket, false);
        socket.ping();
      }
    }
    if (checking) return;
    checking = true;
    try {
      // One shared watermark read recovers the final committed ball if publication was interrupted.
      const { rows } = await pool.query("SELECT id,last_seq FROM matches");
      for (const row of rows)
        publish(row.id, { type: "watermark", seq: row.last_seq });
    } catch (error) {
      console.error("Watermark check failed", (error as Error).message);
    } finally {
      checking = false;
    }
  }, 5000);
  heartbeat.unref();
  return async () => {
    resetters.delete(reset);
    clearInterval(heartbeat);
    for (const socket of wss.clients) socket.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
  };
}
