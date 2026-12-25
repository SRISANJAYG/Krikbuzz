import "dotenv/config";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import argon2 from "argon2";

test("migrations, demo seed, and admin provisioning work in an isolated database", async () => {
  assert(
    process.env.DATABASE_URL,
    "Set DATABASE_URL before running database checks",
  );
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  const databaseName = `krikbuzz_test_${randomBytes(8).toString("hex")}`;
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = `/${databaseName}`;
  const password = randomBytes(24).toString("hex");
  const environment = {
    ...process.env,
    DATABASE_URL: url.toString(),
    ADMIN_EMAIL: "admin@example.test",
    ADMIN_PASSWORD: password,
    ADMIN_NAME: "Test Admin",
  };
  const database = new pg.Client({ connectionString: url.toString() });
  try {
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    const run = (script: string) =>
      execFileSync(process.execPath, ["--import", "tsx", script], {
        env: environment,
        stdio: "pipe",
        timeout: 30000,
      });
    run("scripts/migrate.ts");
    run("scripts/migrate.ts");
    run("scripts/provision-admin.ts");
    run("scripts/provision-admin.ts");
    await database.connect();
    const matches = await database.query(
      "SELECT * FROM matches WHERE id = 'demo'",
    );
    assert.equal(matches.rowCount, 1);
    assert.equal(matches.rows[0].last_seq, 0);
    assert.equal(matches.rows[0].rosters.length, 2);
    assert.equal((await database.query("SELECT * FROM innings")).rowCount, 3);
    assert.equal(
      (
        await database.query(
          "SELECT * FROM prediction_targets WHERE status = 'open'",
        )
      ).rowCount,
      3,
    );
    assert.equal(
      (await database.query("SELECT * FROM schema_migrations")).rowCount,
      4,
    );
    const users = await database.query("SELECT * FROM users");
    assert.equal(users.rowCount, 1);
    assert.equal(users.rows[0].role, "admin");
    assert(await argon2.verify(users.rows[0].password_hash, password));
  } finally {
    await database.end();
    await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
    await admin.end();
  }
});
