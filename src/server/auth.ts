import { randomUUID } from "node:crypto";
import argon2 from "argon2";
import jwt from "jsonwebtoken";
import { Router } from "express";
import type { Request } from "express";
import { z } from "zod";
import { pool } from "./db.js";
import { HttpError } from "./errors.js";
import { rateLimit } from "./limit.js";
import type { User } from "../shared/types.js";

const email = z
  .email()
  .max(254)
  .transform((value) => value.toLowerCase());
const login = z.object({ email, password: z.string().min(1).max(128) });
const signup = login.extend({
  password: z.string().min(8).max(128),
  name: z.string().trim().min(2).max(60),
});
const limiter = rateLimit("auth", 20, 60000);
function secret() {
  const value = process.env.JWT_SECRET;
  if (!value || value.length < 32)
    throw new HttpError(
      503,
      "AUTH_UNAVAILABLE",
      "Authentication is not configured.",
    );
  return value;
}
function session(user: User) {
  return {
    token: jwt.sign({}, secret(), {
      subject: user.id,
      expiresIn: "12h",
      algorithm: "HS256",
      issuer: "krikbuzz",
    }),
    user,
  };
}
export async function authenticate(request: Request): Promise<User> {
  const token = request.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
  if (!token) throw new HttpError(401, "UNAUTHORIZED", "Sign in to continue.");
  let subject: string;
  const key = secret();
  try {
    const payload = jwt.verify(token, key, {
      algorithms: ["HS256"],
      issuer: "krikbuzz",
    });
    if (typeof payload === "string" || !payload.sub)
      throw new Error("Missing subject");
    subject = z.uuid().parse(payload.sub);
  } catch {
    throw new HttpError(
      401,
      "UNAUTHORIZED",
      "Your session has expired. Please sign in again.",
    );
  }
  const { rows } = await pool.query<User>(
    "SELECT id,email,name,role FROM users WHERE id=$1",
    [subject],
  );
  if (!rows[0])
    throw new HttpError(401, "UNAUTHORIZED", "Please sign in again.");
  return rows[0];
}
export const authRouter = Router();
authRouter.use(async (request, _response, next) => {
  await limiter.reserve(request.ip || "unknown");
  next();
});
authRouter.post("/signup", async (request, response) => {
  const body = signup.parse(request.body);
  secret();
  const hash = await argon2.hash(body.password, { type: argon2.argon2id });
  try {
    const { rows } = await pool.query<User>(
      "INSERT INTO users (id,email,name,password_hash) VALUES ($1,$2,$3,$4) RETURNING id,email,name,role",
      [randomUUID(), body.email, body.name, hash],
    );
    response.status(201).json(session(rows[0]));
  } catch (error) {
    if ((error as { code: string }).code === "23505")
      throw new HttpError(
        409,
        "EMAIL_EXISTS",
        "This email is already registered.",
      );
    throw error;
  }
});
authRouter.post("/login", async (request, response) => {
  const body = login.parse(request.body);
  const { rows } = await pool.query<User & { password_hash: string }>(
    "SELECT * FROM users WHERE email=$1",
    [body.email],
  );
  const user = rows[0];
  if (!user || !(await argon2.verify(user.password_hash, body.password)))
    throw new HttpError(
      401,
      "INVALID_CREDENTIALS",
      "Email or password is incorrect.",
    );
  response.json(
    session({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    }),
  );
});
