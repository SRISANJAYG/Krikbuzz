import { createClient } from "redis";
import { randomUUID } from "node:crypto";
import type { SocketEvent } from "../shared/types.js";
import { pool } from "./db.js";
import { deliverLocal, recoverSockets } from "./socket.js";
import { HttpError } from "./errors.js";

type RedisClient = ReturnType<typeof createClient>;
let commands: RedisClient | undefined;
const namespace = () => process.env.REDIS_NAMESPACE || "krikbuzz";
export async function startRedis() {
  const url = process.env.REDIS_URL;
  if (!url) return async () => {};
  commands = createClient({
    url,
    disableOfflineQueue: true,
    socket: { connectTimeout: 3000 },
  });
  const subscriber = commands.duplicate();
  commands.on("error", (error) =>
    console.error("Redis command connection", error.message),
  );
  subscriber.on("error", (error) =>
    console.error("Redis subscription connection", error.message),
  );
  subscriber.on("reconnecting", recoverSockets);
  const lastIds = new Map<string, bigint>();
  await Promise.all([commands.connect(), subscriber.connect()]);
  await subscriber.subscribe(`${namespace()}:events`, (message) => {
    const envelope = JSON.parse(message) as {
      id: string;
      matchId: string;
      event: SocketEvent;
    };
    const id = BigInt(envelope.id);
    if (id <= (lastIds.get(envelope.matchId) || 0n)) return;
    lastIds.set(envelope.matchId, id);
    const event =
      envelope.event.type === "ball"
        ? {
            ...envelope.event,
            broadcastAt: Date.now(),
            broadcastMonotonicNs: process.hrtime.bigint().toString(),
          }
        : envelope.event;
    deliverLocal(envelope.matchId, event);
  });
  // Clients reconnect from durable state after the subscriber restores its connection.
  subscriber.on("ready", recoverSockets);
  return async () => {
    await Promise.all([subscriber.close(), commands!.close()]);
    commands = undefined;
  };
}
const reserveScript = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - tonumber(ARGV[1]))
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], ARGV[1])
return 1`;
export async function reserveSharedSlot(
  scope: string,
  key: string,
  count: number,
  duration: number,
) {
  if (!commands?.isReady)
    throw new HttpError(
      503,
      "RATE_LIMIT_UNAVAILABLE",
      "The shared service is recovering. Please try again shortly.",
    );
  try {
    const accepted = await commands.eval(reserveScript, {
      keys: [
        `${namespace()}:limit:${scope}:${key}`,
      ],
      arguments: [String(duration), String(count), randomUUID()],
    });
    if (accepted !== 1)
      throw new HttpError(
        429,
        "RATE_LIMIT",
        "Too many requests. Please wait and try again.",
      );
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      503,
      "RATE_LIMIT_UNAVAILABLE",
      "The shared service is recovering. Please try again shortly.",
    );
  }
}
export function startRelay() {
  let stopped = false;
  let timer: NodeJS.Timeout;
  let pending: Promise<void> = Promise.resolve();
  async function tick() {
    try {
      if (commands?.isReady) {
        const { rows } = await pool.query(
          "SELECT id::text,match_id,event FROM event_outbox WHERE published_at IS NULL ORDER BY id LIMIT 100",
        );
        for (const row of rows) {
          if (stopped) break;
          await commands.publish(
            `${namespace()}:events`,
            JSON.stringify({
              id: row.id,
              matchId: row.match_id,
              event: row.event,
            }),
          );
          await pool.query(
            "UPDATE event_outbox SET published_at=now() WHERE id=$1",
            [row.id],
          );
        }
      }
    } catch (error) {
      console.error("Outbox relay retry", (error as Error).message);
    }
    if (!stopped)
      timer = setTimeout(() => {
        pending = tick();
      }, 30);
  }
  pending = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await pending;
  };
}
