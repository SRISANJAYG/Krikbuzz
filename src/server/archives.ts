import { brotliCompress, brotliDecompress, constants } from "node:zlib";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { pool } from "./db.js";

const compress = promisify(brotliCompress);
const decompress = promisify(brotliDecompress);
const digest = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export async function archivedRows(
  client: Pick<PoolClient, "query">, id: string, since: number, cutoff: number, limit?: number,
) {
  const { rows } = await client.query(
    `SELECT payload,sha256 FROM delivery_archives WHERE match_id=$1 AND last_seq>$2 AND first_seq<=$3 ORDER BY first_seq ${limit ? "LIMIT $4" : ""}`,
    limit ? [id, since, cutoff, limit] : [id, since, cutoff],
  );
  const deliveries = [];
  for (const archive of rows) {
    const bytes = await decompress(archive.payload, { maxOutputLength: 4 * 1024 * 1024 });
    if (digest(bytes) !== archive.sha256) throw new Error("Delivery archive integrity check failed");
    deliveries.push(...JSON.parse(bytes.toString("utf8")));
    if (limit && deliveries.filter((row) => row.seq > since && row.seq <= cutoff).length >= limit) break;
  }
  return deliveries.filter((row) => row.seq > since && row.seq <= cutoff);
}

// Complete rows are moved atomically into a lossless archive, never discarded.
// Retain the latest three fixtures for scoring, AI jobs and current-match Ask.
export async function archiveCompletedFixture(matchId?: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const eligible = (await client.query(
      `SELECT d.match_id,i.fixture FROM deliveries d
       JOIN innings i ON i.match_id=d.match_id AND i.id=d.innings
       JOIN matches m ON m.id=d.match_id
       WHERE i.fixture < m.fixture-2 AND ($1::text IS NULL OR d.match_id=$1)
       GROUP BY d.match_id,i.fixture
       HAVING bool_and(d.commentary IS NOT NULL AND d.snapshot ? 'details')
       AND NOT EXISTS (SELECT 1 FROM innings x WHERE x.match_id=d.match_id AND x.fixture=i.fixture AND (x.status<>'completed' OR x.summary IS NULL))
       ORDER BY i.fixture LIMIT 1`, [matchId || null],
    )).rows[0];
    if (!eligible) { await client.query("COMMIT"); return null; }
    await client.query("SELECT id FROM matches WHERE id=$1 FOR UPDATE", [eligible.match_id]);
    const { rows } = await client.query(
      `SELECT d.* FROM deliveries d JOIN innings i ON i.match_id=d.match_id AND i.id=d.innings
       WHERE d.match_id=$1 AND i.fixture=$2 ORDER BY d.seq`, [eligible.match_id, eligible.fixture],
    );
    if (!rows.length) { await client.query("COMMIT"); return null; }
    const raw = Buffer.from(JSON.stringify(rows));
    const payload = await compress(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
    if (!(await decompress(payload)).equals(raw)) throw new Error("Archive round trip failed");
    await client.query(
      `INSERT INTO delivery_archives(match_id,fixture,first_seq,last_seq,delivery_count,sha256,payload) VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [eligible.match_id, eligible.fixture, rows[0].seq, rows.at(-1)!.seq, rows.length, digest(raw), payload],
    );
    await client.query("DELETE FROM deliveries WHERE match_id=$1 AND seq BETWEEN $2 AND $3", [eligible.match_id, rows[0].seq, rows.at(-1)!.seq]);
    await client.query("COMMIT");
    return { matchId: eligible.match_id, fixture: eligible.fixture, deliveries: rows.length, rawBytes: raw.length, compressedBytes: payload.length };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export function startArchives() {
  let stopped = false;
  let timer: NodeJS.Timeout;
  let pending = Promise.resolve();
  async function tick() {
    try { await archiveCompletedFixture(); }
    catch (error) { console.error("Archive retry", (error as Error).message); }
    if (!stopped) timer = setTimeout(() => { pending = tick(); }, 60000);
  }
  pending = tick();
  return async () => { stopped = true; clearTimeout(timer); await pending; };
}
