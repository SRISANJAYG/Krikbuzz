import express from "express";
import type { ErrorRequestHandler } from "express";
import { pool } from "./db.js";
import { z, ZodError } from "zod";
import { authRouter, authenticate } from "./auth.js";
import { HttpError } from "./errors.js";
import { rateLimit } from "./limit.js";
import {
  balls,
  matchState,
  leaderboard,
  chatHistory,
  transaction,
} from "./store.js";
import { enqueueEvent } from "./events.js";
import { cursor, publish } from "./socket.js";
import { recordDelivery, randomOutcome, placePick } from "./engine.js";
import { AiService } from "./ai.js";
import { providerConfigured } from "./providers.js";

export function createApp(ai = new AiService()) {
  const app = express();
  const chatLimit = rateLimit("chat", 5, 10000);
  const askLimit = rateLimit("ask", 20, 60000);
  app.disable("x-powered-by");
  app.set(
    "trust proxy",
    z.coerce
      .number()
      .int()
      .min(0)
      .max(5)
      .parse(process.env.TRUST_PROXY_HOPS || "0"),
  );
  app.use(express.json({ limit: "16kb" }));
  app.get("/api/health", (_request, response) => {
    response.json({ status: "ok" });
  });
  app.get("/api/time", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.json({ now: Date.now() });
  });
  app.get("/api/matches", async (_request, response) => {
    const { rows } = await pool.query("SELECT id FROM matches ORDER BY id");
    response.json(await Promise.all(rows.map((row) => matchState(row.id))));
  });
  app.use("/api/auth", authRouter);
  app.get("/api/me", async (request, response) =>
    response.json(await authenticate(request)),
  );
  app.get("/api/capabilities", (_request, response) =>
    response.json({
      hostedAi: providerConfigured(),
    }),
  );
  app.get("/api/matches/:id/balls", async (request, response) => {
    const since = cursor(request.query.since);
    await matchState(request.params.id);
    response.json({ balls: await balls(request.params.id, since) });
  });
  app.get("/api/matches/:id/leaderboard", async (request, response) =>
    response.json(await leaderboard(request.params.id)),
  );
  app.get("/api/matches/:id/chat", async (request, response) => {
    await matchState(request.params.id);
    response.json({ messages: await chatHistory(request.params.id) });
  });
  app.get("/api/matches/:id/summaries", async (request, response) => {
    await matchState(request.params.id);
    const { rows } = await pool.query(
      "SELECT summary FROM innings WHERE match_id=$1 AND summary IS NOT NULL ORDER BY id DESC LIMIT 4",
      [request.params.id],
    );
    response.json({ summaries: rows.map((row) => row.summary) });
  });
  app.get("/api/matches/:id/predictions", async (request, response) => {
    const user = await authenticate(request);
    await matchState(request.params.id);
    const { rows } = await pool.query(
      `SELECT p.id,p.innings,p.over_number AS over,p.bucket,t.status,r.points,i.fixture,i.batting_team AS "battingTeam"
    FROM predictions p JOIN prediction_targets t USING (match_id,innings,over_number)
    JOIN innings i ON i.match_id=p.match_id AND i.id=p.innings
    LEFT JOIN prediction_results r ON r.prediction_id=p.id WHERE p.match_id=$1 AND p.user_id=$2 ORDER BY p.innings DESC,p.over_number DESC LIMIT 50`,
      [request.params.id, user.id],
    );
    response.json({ picks: rows });
  });
  app.post("/api/matches/:id/predictions", async (request, response) => {
    const user = await authenticate(request);
    const body = z
      .object({
        innings: z.number().int().positive(),
        over: z.number().int().min(1).max(4),
        bucket: z.enum(["0-5", "6-10", "11+"]),
      })
      .parse(request.body);
    response
      .status(201)
      .json(
        await placePick(
          request.params.id,
          user.id,
          body.innings,
          body.over,
          body.bucket,
        ),
      );
  });
  app.post("/api/matches/:id/simulate", async (request, response) => {
    const user = await authenticate(request);
    if (user.role !== "admin")
      throw new HttpError(403, "FORBIDDEN", "An admin account is required.");
    response.json(
      await recordDelivery(request.params.id, randomOutcome(), publish),
    );
  });
  app.post("/api/matches/:id/chat", async (request, response) => {
    const user = await authenticate(request);
    const { text } = z
      .object({ text: z.string().trim().min(1).max(500) })
      .parse(request.body);
    await chatLimit.reserve(user.id);
    await matchState(request.params.id);
    await ai.moderate(text);
    const message = await transaction(async (client) => {
      await client.query("SELECT id FROM matches WHERE id=$1 FOR UPDATE", [
        request.params.id,
      ]);
      const { rows } = await client.query(
        `INSERT INTO chat (match_id,user_id,text) VALUES ($1,$2,$3) RETURNING id::text,created_at AS "createdAt"`,
        [request.params.id, user.id, text],
      );
      const saved = {
        type: "chat" as const,
        ...rows[0],
        name: user.name,
        text,
      };
      await enqueueEvent(client, request.params.id, saved);
      return saved;
    });
    publish(request.params.id, message);
    response.status(201).json(message);
  });
  app.post("/api/matches/:id/ask", async (request, response) => {
    await askLimit.reserve(request.ip || "unknown");
    const { question } = z
      .object({ question: z.string().trim().min(2).max(500) })
      .parse(request.body);
    response.json({ answer: await ai.ask(request.params.id, question) });
  });
  app.use("/api", (_request, response) => {
    response
      .status(404)
      .json({ error: { code: "NOT_FOUND", message: "Endpoint not found" } });
  });
  const handleError: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    if (error instanceof ZodError) {
      response.status(400).json({
        error: {
          code: "INVALID_INPUT",
          message: error.issues.map((issue) => issue.message).join(". "),
        },
      });
      return;
    }
    if (error instanceof HttpError) {
      if (error.status === 429) response.setHeader("Retry-After", "10");
      response
        .status(error.status)
        .json({ error: { code: error.code, message: error.message } });
      return;
    }
    if (error.type === "entity.parse.failed") {
      response
        .status(400)
        .json({ error: { code: "INVALID_JSON", message: "Send valid JSON" } });
      return;
    }
    if (error.type === "entity.too.large") {
      response.status(413).json({
        error: {
          code: "BODY_TOO_LARGE",
          message: "Request body is too large",
        },
      });
      return;
    }
    console.error("Request failed", error.message);
    response.status(503).json({
      error: {
        code: "SERVICE_UNAVAILABLE",
        message: "The service is temporarily unavailable. Please try again.",
      },
    });
  };
  app.use(handleError);
  return app;
}
export const app = createApp();
