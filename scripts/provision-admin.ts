import { randomUUID } from "node:crypto";
import argon2 from "argon2";
import { z } from "zod";
import { pool } from "../src/server/db.js";

try {
  const email = z.email().parse(process.env.ADMIN_EMAIL?.trim().toLowerCase());
  const password = z.string().min(12).parse(process.env.ADMIN_PASSWORD);
  const name = z
    .string()
    .trim()
    .min(1)
    .parse(process.env.ADMIN_NAME || "Admin");
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  await pool.query(
    `INSERT INTO users (id, email, name, password_hash, role) VALUES ($1,$2,$3,$4,'admin')
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, role = 'admin'`,
    [randomUUID(), email, name, hash],
  );
  console.log("Admin provisioned");
} finally {
  await pool.end();
}
