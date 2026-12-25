import "dotenv/config";
import pg from "pg";
import { createHash } from "node:crypto";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 3000,
  max: 10,
});

pool.on("error", (error) => {
  console.error("Idle database connection failed", error.message);
});

const statementNames = new Map<string, string>();
// Session pooling keeps prepared statements available on their connection and
// avoids resending scoring SQL on every delivery. Values still use parameters.
export function preparedQuery<T extends pg.QueryResultRow = any>(
  client: Pick<pg.PoolClient, "query">, text: string, values?: unknown[],
) {
  if (!/^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(text)) return client.query<T>(text, values);
  let name = statementNames.get(text);
  if (!name) {
    name = `k_${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;
    statementNames.set(text, name);
  }
  return client.query<T>({ name, text, values });
}
