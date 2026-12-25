import "dotenv/config";
import assert from "node:assert/strict";
import pg from "pg";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";

// Isolated local-only wire measurement; never run against a hosted database.
const original = new URL(process.env.DATABASE_URL);
assert(["localhost", "127.0.0.1", "[::1]"].includes(original.hostname));
const seconds = Number(process.env.CAPACITY_SECONDS || 120);
assert(Number.isInteger(seconds) && seconds >= 20 && seconds <= 300);
const admin = new pg.Client({ connectionString: original.toString() });
await admin.connect();
const name = `krikbuzz_capacity_${randomBytes(6).toString("hex")}`;
const direct = new URL(original);
direct.pathname = `/${name}`;
let outgoing = 0, incoming = 0, child;
const connections = new Set();
const proxy = net.createServer(socket => {
  const upstream = net.connect(Number(original.port || 5432), "127.0.0.1");
  connections.add(socket); connections.add(upstream);
  socket.on("data", bytes => outgoing += bytes.length);
  upstream.on("data", bytes => incoming += bytes.length);
  socket.pipe(upstream); upstream.pipe(socket);
  socket.on("error", () => {}); upstream.on("error", () => {});
});
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  const env = { ...process.env, DATABASE_URL: direct.toString(), REDIS_URL: "", DEPLOYMENT_STANDBY: "false", AI_PROVIDER: "custom", AI_API_KEY: "capacity-test", AI_MODEL: "test", AI_BASE_URL: "http://127.0.0.1:1", AI_MAX_REQUESTS_PER_DAY: "0", ARCHIVE_OLD_FIXTURES: "true" };
  const migration = spawnSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], { env, encoding: "utf8" });
  assert.equal(migration.status, 0, migration.stderr);
  const seed = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    const {recordDelivery}=await import('./src/server/engine.ts');
    const {pool}=await import('./src/server/db.ts');
    const {AiService}=await import('./src/server/ai.ts');
    const {generateSummary}=await import('./src/server/summaries.ts');
    for(let f=0;f<5;f++){for(let b=0;b<24;b++)await recordDelivery('demo',{batterRuns:0,extraType:null,wicket:false},()=>{});await recordDelivery('demo',{batterRuns:1,extraType:null,wicket:false},()=>{});}
    await pool.query("UPDATE deliveries SET commentary='Stored benchmark commentary',commentary_source='fallback'");
    const ai=new AiService(async()=>{throw Error('benchmark fallback')});
    const innings=(await pool.query("SELECT id FROM innings WHERE status='completed'")).rows;
    for(const row of innings)await generateSummary('demo',row.id,ai);
    await pool.end();
  `], { env, encoding: "utf8" });
  assert.equal(seed.status, 0, seed.stderr);
  await new Promise(resolve => proxy.listen(0, "127.0.0.1", resolve));
  const via = new URL(direct);
  via.hostname = "127.0.0.1"; via.port = String(proxy.address().port);
  const temporary = net.createServer();
  await new Promise(resolve => temporary.listen(0, "127.0.0.1", resolve));
  const port = temporary.address().port;
  await new Promise(resolve => temporary.close(resolve));
  child = spawn(process.execPath, ["--import", "tsx", "src/server/index.ts"], { env: { ...env, DATABASE_URL: via.toString(), PORT: String(port) }, stdio: "ignore" });
  await new Promise(resolve => setTimeout(resolve, 5000));
  assert.equal(child.exitCode, null, "Test server exited");
  const first = (await (await fetch(`http://127.0.0.1:${port}/api/matches`)).json())[0];
  outgoing = 0; incoming = 0;
  await new Promise(resolve => setTimeout(resolve, seconds * 1000));
  const response = await fetch(`http://127.0.0.1:${port}/api/matches`);
  const match = (await response.json())[0];
  assert(match.lastSeq - first.lastSeq >= Math.floor(seconds / 3), "Test simulator did not advance");
  const report = {
    timestamp: new Date().toISOString(), sampleSeconds: seconds,
    postgresBytes: { outgoing, incoming }, deliveries: match.lastSeq - first.lastSeq,
    projected31DayIdleDemoBytes: {
      outgoing: Math.ceil(outgoing / seconds * 86400 * 31),
      bothDirections: Math.ceil((outgoing + incoming) / seconds * 86400 * 31),
    },
    note: "Local plaintext PostgreSQL proxy, seeded old fixtures to include archival, no viewers, real AI disabled. Extrapolation excludes TLS framing, provider traffic, user traffic and maintenance. Not a free-quota guarantee.",
  };
  await writeFile("reports/capacity-local.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
} finally {
  child?.kill();
  for (const connection of connections) connection.destroy();
  proxy.close();
  await new Promise(resolve => setTimeout(resolve, 300));
  await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  await admin.end();
}
