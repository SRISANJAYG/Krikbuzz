import type { PoolClient } from "pg";
import type { SocketEvent } from "../shared/types.js";

export async function enqueueEvent(
  client: Pick<PoolClient, "query">,
  matchId: string,
  event: SocketEvent,
) {
  if (!process.env.REDIS_URL) return;
  await client.query(
    "INSERT INTO event_outbox (match_id,event) VALUES ($1,$2)",
    [matchId, JSON.stringify(event)],
  );
}
