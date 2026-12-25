import "dotenv/config";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import pg from "pg";

if (!process.env.DATABASE_URL)
  throw new Error("Set DATABASE_URL for integration checks.");
const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
await admin.connect();
const name = `krikbuzz_integration_${randomBytes(8).toString("hex")}`;
const url = new URL(process.env.DATABASE_URL);
url.pathname = `/${name}`;
const env = {
  ...process.env,
  DATABASE_URL: url.toString(),
  REDIS_URL: "",
  AI_PROVIDER: "custom",
  AI_API_KEY: "integration-test-key",
  AI_MODEL: "integration-test-model",
  AI_BASE_URL: "http://127.0.0.1:1",
};
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  const migration = spawnSync(
    process.execPath,
    ["--import", "tsx", "scripts/migrate.ts"],
    { env, stdio: "inherit" },
  );
  if (migration.status !== 0) throw new Error("Integration migrations failed.");
  const tests = spawnSync(
    process.execPath,
    ["--import", "tsx", "--test", "tests/app.integration.ts"],
    { env, stdio: "inherit", timeout: 180000 },
  );
  process.exitCode = tests.status === 0 ? 0 : 1;
} finally {
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.end();
}
