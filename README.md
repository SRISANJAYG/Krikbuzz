# Krikbuzz Live

A mobile-first cricket match centre with a persistent exhibition between Coastal XI and Metro XI. Fans can follow scores and ball-by-ball commentary, reconnect to missed deliveries, predict overs, view standings, chat, and ask questions grounded in stored match data.

[Open the live demo](https://krikbuzz-live-sglv.onrender.com). Free hosting can take about a minute to wake after inactivity; AI features depend on available provider quota.

## Run locally

Use Node.js 24 and Docker Compose for PostgreSQL 17. These commands work in Windows PowerShell. On other shells use `npm` in place of `npm.cmd`.

```powershell
npm.cmd ci
npm.cmd run env:init
docker compose up -d --wait db
npm.cmd run db:migrate
npm.cmd run dev
```

Open http://localhost:5173. Vite proxies the API and WebSocket to port 3001. The environment initializer copies [.env.example](.env.example) with a random signing secret and preserves any existing `.env`. The default local PostgreSQL port is 55432. If you change it, update `POSTGRES_PORT` and `DATABASE_URL` together. Migrations seed `demo` and can be rerun.

For a production-style local preview, stop the dev server, run `npm.cmd run build` and `npm.cmd start`, then open http://localhost:3001. Run one server per database unless the Redis profile is configured.

## Test logins

Guests can view scores, feed, recaps, standings, and Ask. For predictions and chat, open **Sign in → New here? Create an account** and enter a name, a unique email such as `reviewer+your-name@example.com`, and a password of at least eight characters. Signup creates a fan session. Sign out and sign in again to test login. Sessions expire after 12 hours.

For admin testing, set `ADMIN_EMAIL`, `ADMIN_NAME`, and `ADMIN_PASSWORD` (12 characters minimum) in the local environment, then run `npm.cmd run db:provision-admin`. An unauthenticated simulation request returns 401. A signed-in fan receives 403.

## Feature status

| Requirement | Verification status |
| --- | --- |
| M1–M2 Auth, roles, match, and scorecard | Verified. The simulator targets a 2.6-second interval and persists match history across fixtures. |
| M3 WebSocket delivery and replay | Independent cloud 50-client check passed: maximum conservative latency bound 218 ms, maximum ball interval 2.694 s, ordered reconnect with no gaps, duplicates or reorders. [Hosted evidence](reports/ws-cloud.json). |
| M4 Predictions and standings | Verified. Opening picks are available before their innings starts. The first delivery locks picks, and exact and adjacent picks earn 10 and 3 points respectively. |
| M5–M6 Chat and AI | Hosted real commentary, safe-chat approval, abuse blocking (422), and grounded Ask verified. Free quota exhaustion was also observed; chat fails closed and factual fallbacks remain available. See the [verification record](reports/verification.md). |
| M7 Mobile and accessibility | Verified in Chrome across phone and desktop sizes, including keyboard controls and reduced motion. |
| G1–G2 Redis and innings recaps | Verified across two local instances and in summary tests. Redis is optional for a single instance. |

## Architecture

React and Vite serve the interface. Express serves the production build, HTTP API, and WebSocket from one origin. PostgreSQL commits each delivery, its score, and prediction changes atomically. Reconnecting browsers replay from the last applied sequence. AI runs outside the scoring transaction. Optional Redis distributes committed events and shares quotas across instances. [Diagrams, data model, replay details, and trade-offs](ARCHITECTURE.md)

## API contract

Use `Authorization: Bearer <token>` for protected routes.

| Route | Contract |
| --- | --- |
| `GET /api/health` | Returns `{"status":"ok"}`. |
| `POST /api/auth/signup` | Accepts `{email,password,name}` and returns `{token,user}`. |
| `POST /api/auth/login` | Accepts `{email,password}` and returns `{token,user}`. |
| `GET /api/matches` | Lists matches, including `demo`, with the score and prediction targets. |
| `GET /api/matches/:id/balls?since=<seq>` | Returns `{balls:[...]}` in sequence order after the cursor. |
| `WebSocket /ws?matchId=<id>&since=<seq>` | Replays missed deliveries and streams live events. Each delivery has top-level `type:"ball"` and an increasing integer `seq`. |
| `POST /api/matches/:id/predictions` | Authenticated. Accepts `{innings,over,bucket}` with bucket `0-5`, `6-10`, or `11+`. Closed or duplicate picks return 409. |
| `GET /api/matches/:id/leaderboard` | Returns persisted points, ranks, and a version. |
| `POST /api/matches/:id/chat` | Authenticated. Accepts `{text}`. Returns 422 for blocked content, 429 for a sixth attempt within ten seconds per account, and 503 when moderation fails. |
| `POST /api/matches/:id/ask` | Accepts `{question}` and returns `{answer}`. |
| `POST /api/matches/:id/simulate` | Admin only. Records one additional simulated delivery. |

Supporting reads include saved picks, chat history, innings summaries, `/api/me`, `/api/capabilities`, and `/api/time` for latency calibration. The assessment specifies API endpoints and names no AI function-calling tools.

## AI usage log

OpenAI Codex assisted with planning, implementation, debugging, tests, and documentation. This included auth, scoring, replay, the provider integration, Redis, and the match UI. The project owner supplied requirements, directed revisions, and configured provider access. The owner is responsible for reviewing the implementation and making a truthful authorship and understanding declaration.

| Runtime task | Provider input and safeguards |
| --- | --- |
| Commentary | Sends isolated facts for each delivery. Validates one line per sequence and falls back to factual text on invalid output or unavailable quota. Stores each line's source. |
| Ask | Sends the question for intent and scope classification. The server computes facts at a captured sequence and handles unsupported questions. |
| Chat | Sends the submitted text for moderation. Only an approved message is stored or published. |
| Recaps | Sends three server-computed highlights. The model can order them, and fixed ordering is available as a fallback. |

Use `AI_PROVIDER=groq` with `GROQ_API_KEY` and optional `GROQ_MODEL` (default `openai/gpt-oss-20b`). Use `AI_PROVIDER=openai` with `AI_API_KEY` and `AI_MODEL`, or `AI_PROVIDER=custom` with those variables and `AI_BASE_URL`. For custom endpoints, use HTTPS or a loopback HTTP endpoint for tests. Keep provider credentials in the server environment and restart after changes. Only submit public match questions and chat text you are comfortable sending to the configured provider.

The app caps requests, estimated tokens, concurrency, and completion tokens. Its Groq defaults allow 10 total requests/minute and 90/day, with background caps of 4/minute and 65/day. Background work also leaves headroom for chat and Ask. Commentary collects up to 10 deliveries or 21 seconds per batch by default. See [.env.example](.env.example) for overrides. A zero total cap stops provider calls in that scope. A zero background cap leaves interactive requests enabled.

## Test and maintain

| Command | Coverage and prerequisites |
| --- | --- |
| `npm.cmd test` | Unit checks for scoring, provider budgets, commentary validation, and clock calibration. |
| `npm.cmd run test:db` | Migrations, demo seeding, and admin provisioning on an isolated database. |
| `npm.cmd run test:integration` | Auth, scoring, predictions, replay, chat, AI failure handling, and summaries. The configured PostgreSQL account needs permission to create test databases. |
| `npm.cmd run build` | TypeScript and the Vite production build. |
| `npm.cmd run test:browser` | Chrome walkthrough against the running app. Set `TEST_URL` to test a different origin. |
| `npm.cmd run test:ws -- --clients 50` | Live delivery order, latency, cadence, and replay against the running app. |
| `npm.cmd run verify:ai` | Real provider calls and deliberate outage checks in an isolated database. Requires working credentials and quota. |
| `npm.cmd run check:submission` | Required documents and a targeted credential scan of working files and reachable Git history. |

For the two-instance Redis check, run `docker compose -f compose.yaml -f compose.redis.yaml up -d --wait db redis`, then `npm.cmd run test:redis`. The test uses an isolated database and restarts the project Redis container. For native multi-instance work, use `REDIS_URL` and the same `REDIS_NAMESPACE` across instances. The default local Redis port is 56379. [Verification results and screenshots](reports/verification.md)

## Containers and deployment

The local Docker web profile serves port 3002. Stop the native server first, then run:

```powershell
docker compose build app
docker compose --profile app run --rm app npm run db:migrate
docker compose --profile app up -d --wait app
```

For the local Redis profile, add `-f compose.yaml -f compose.redis.yaml` after `docker compose` in those commands and build `app app2`. The two instances serve ports 3002 and 3003.

The free deployment uses Render for the Docker web service and Supabase Free for PostgreSQL. [render.yaml](render.yaml) selects a free Frankfurt web instance and requests `DATABASE_URL` and `GROQ_API_KEY` as server secrets. It generates `JWT_SECRET` and runs migrations before starting the app. In Supabase, use a dedicated project with the Data API disabled. Supply its session-pooler connection string on port 5432 with `sslmode=verify-full`. Session pooling supports the simulator's session advisory lock.

The Docker image trusts the bundled public [Supabase Root 2021 CA](https://supabase-downloads.s3-ap-southeast-1.amazonaws.com/prod/ssl/prod-ca-2021.crt) through `NODE_EXTRA_CA_CERTS`; database certificate and hostname verification remain enabled. Its certificate SHA-256 fingerprint is `807025AD50D4ED219D2C9C7D299C004F824EB00CF7F65AFEF607D07B72E6CAFA`; it expires on 26 April 2031. Review the CA before its expiry or a provider rotation.

The hosted Blueprint selects Groq's `openai/gpt-oss-20b`, capped at 55 app requests per day, including at most 20 background commentary/summary requests, to reserve capacity for interactive use. The deployment switched back from 120B when that model's account quota was exhausted and a real 20B request succeeded. Local defaults remain configurable. App budgets are per process unless Redis is configured; restarts and other clients can consume additional account capacity. The provider's account quotas remain authoritative, and changing the model does not guarantee continuous AI availability.

`DEPLOYMENT_STANDBY=true` handles Render's temporary container overlap: the replacement passes the hosting health check, returns retryable 503 responses for application APIs, and retries the simulator lock until the old container drains. WebSockets reconnect and replay persisted deliveries after ownership transfers. A rollout can therefore briefly interrupt the live view. This mode is for a single service's deployment handover; use Redis for multiple active instances.

Render's free service can sleep after 15 minutes without traffic. Supabase Free has a 500 MB database limit and pauses inactive projects after a week. Ledger growth and provider quotas also limit continuous operation. Public smoke checks passed, but this free setup does not guarantee the brief's always-live behavior or availability through 31 January 2027. [Render limits](https://render.com/docs/free) · [Supabase limits](https://supabase.com/pricing)

An active free UptimeRobot HTTP/S monitor checks `https://krikbuzz-live-sglv.onrender.com/api/matches` every five minutes, exercising both the app and database. Its first check reported Up on 26 December 2026. It operates without a local computer and remains active until the owner pauses it. The public `availability.yml` workflow additionally checks health and persisted simulator progression on a five-minute schedule through 31 January 2027, 23:59 IST; `scripts/check-live.mjs` stops sending requests at that deadline. Actual GitHub runs were hours apart, so that workflow is only a supplementary smoke check. Render's 750 monthly free hours are shared with other services; a 31-day month uses 744 hours for one continuously running instance. Bandwidth, database quotas, provider limits and maintenance still prevent an uptime guarantee. No paid plan or payment method is configured.

The hosted Blueprint enables lossless completed-fixture archives and reduces repeated database traffic. Old deliveries remain available through the original replay API. Run `node scripts/measure-capacity.mjs` against local PostgreSQL to measure a disposable two-minute simulation; it refuses hosted database URLs. Its projections exclude real users, TLS and provider calls and must not be treated as quota guarantees. See [capacity evidence](reports/capacity-local.json) and [compression sample](reports/archive-capacity.json).

See [verification results and known limitations](reports/verification.md). For hosted socket timing run `npm.cmd run test:ws -- --clients 50 --url https://your-real-hostname --output reports/ws-hosted.json`. Remote runs use uncached clock samples and a drift allowance to report conservative latency bounds. Local runs use a shared monotonic clock. Run `npm.cmd run check:submission -- --check-public --url https://your-real-hostname` for public repository metadata, guest HTTP checks and the required README, architecture and environment documents.

## Known limitations

The match is simulated. Full-history replay grows with the delivery ledger, and fan-out at 100,000 connections remains untested. Offline scorecard, voice Ask, and wicket push are deferred. Provider quotas control sustained AI availability. Continuous commentary would require thousands of batch calls per day, plus recaps, exceeding the configured free budget. Commentary and supported Ask use factual fallback during outages or quota limits. Chat requires working moderation. Public HTTPS/WSS and hosted performance were verified for recorded test windows; continuous uptime is not guaranteed.
