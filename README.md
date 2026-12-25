# Krikbuzz Live

A live cricket match centre with automatic two-innings exhibitions, delivery replay, over predictions, rankings, moderated chat, innings recaps, and questions grounded in stored match facts. The lavender interface pairs a deep-purple live score with a recap card, a match-details column, and an over-grouped delivery feed with a key-moments filter. Larger text, stronger contrast, locally bundled fonts, and responsive layouts support phone and desktop use.

The app is running locally at http://localhost:3001. Hosted commentary and moderation require provider settings. Commentary and supported Ask questions have factual fallbacks. Chat returns 503 until moderation is available.

## Run locally

Use Node.js 24 and PostgreSQL 17. On Windows PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

```powershell
npm.cmd ci
npm.cmd run env:init
docker compose up -d --wait db
npm.cmd run db:migrate
npm.cmd run dev
```

Open http://localhost:5173 for development. Vite proxies `/api` and `/ws` to Express on port 3001. The environment command creates a local `.env` with a random signing secret and preserves an existing file. Compose uses local PostgreSQL port 55432 because Windows blocked port 5432. Change `POSTGRES_PORT` and the port in `DATABASE_URL` together if needed.

For the production client served by Express, use the following commands.

```powershell
npm.cmd run build
npm.cmd start
```

Open http://localhost:3001. The default mode runs one application server per database. With Redis configured, multiple instances share one elected simulator and outbox relay. Stop the current server before switching between development, production, and the container profile.

Migrations are atomic and serialized by an advisory lock. Applied filenames are stored in `schema_migrations`. The seed is an exhibition between Coastal XI and Metro XI with fixed original rosters. Fixtures repeat, with sequences and innings IDs increasing across fixture boundaries.

## Accounts and hosted AI

Create fan accounts on the match page. Signup creates a fan, passwords are hashed with Argon2id, and Bearer sessions expire after 12 hours. Admin requests read the current database role. To provision an admin, set `ADMIN_EMAIL`, `ADMIN_PASSWORD` of at least 12 characters, and `ADMIN_NAME` in `.env`, then run the following command. Repeating it updates that account's name, password, and role.

```powershell
npm.cmd run db:provision-admin
```

Configure a hosted provider through `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL`. The adapter expects an OpenAI-compatible Chat Completions endpoint supporting JSON responses. The default base URL is `https://api.openai.com/v1`. Choose a model available to your provider account. Restart the app after changing configuration.

Commentary asks the model for a validated style choice and fills names and numbers from the committed delivery. A bounded background worker persists each result and recovers unfinished work after restart. Provider failures use a factual template. Ask captures a sequence bound, classifies an allowed intent, calculates facts at that bound, and renders server-owned wording. Supported questions have deterministic classification during outages.

The summary worker produces three highlights for each completed innings, covering score, leading batter or tied leaders, and highest-scoring over or tied overs. It labels unfinished overs and includes extras in over totals. Hosted AI can arrange the three factual highlights. Invalid or unavailable model responses use the deterministic ordering. Recaps are persisted, broadcast, recovered on reconnect, and available through `/api/matches/:id/summaries`. The recap selector shows the latest four innings.

Run `npm.cmd run verify:ai` after supplying provider settings. It checks respectful and blocked chat, commentary style validation, summary ordering, and a grounded Ask answer through the configured endpoint. Results are written to `reports/hosted-ai.json`. The key and model are now configured. The live provider returned HTTP 429 with `credit_balance_exhausted`, so hosted verification remains blocked by the account balance. Resolve the balance in the provider's billing settings, rerun verification, and restart the app. Confirmed billing errors pause automatic provider requests until restart. Temporary rate-limit responses use a one-minute cooldown. Local commentary and supported Ask questions retain factual fallbacks during that pause.

Chat reserves a slot before moderation and allows five attempts per rolling ten seconds per account. Blocked content returns 422. Provider failures or invalid moderation return 503 and publish no message. The local runtime uses the hosted adapter. Integration checks inject a stub directly into the app instance.

## Verification

```powershell
npm.cmd test
npm.cmd run test:db
npm.cmd run test:integration
npm.cmd run build
npm.cmd run test:ws -- --clients 50
npm.cmd run test:browser
```

Database checks create and remove isolated databases using the configured PostgreSQL account, which needs permission to create databases. Fourteen integration checks cover auth and roles, extras, strike changes, wickets, chase and fixture rollover, prediction races and awards, replay races, moderation and concurrent limits, pending commentary, grounded Ask, tied summary highlights, and atomic outbox rollback.

The WebSocket script uses the running simulator. It measures 12 deliveries for each of 50 clients and disconnects one client for three deliveries before replaying its missed range. Live timing uses `process.hrtime.bigint()` at server broadcast and client receipt on the same host. Replayed deliveries are checked for completeness and excluded from live latency. The script fails on ordering errors, gaps, duplicates, latency of 1 second or more, or cadence above 3 seconds. This timing mode requires the same host. A remote deployment needs a measured clock offset and uncertainty or a separate conservative bound before claiming hosted latency.

The browser script requires installed Google Chrome, which is available in this workspace. It opens two browser contexts, reloads one offline, checks convergence, signs up, makes a prediction and verifies its award, checks Ask against credited batter runs, tests the over grouping and key-moments filter, checks layouts at 320px, 390px, 768px, and desktop widths, verifies feed and recap text size and contrast, checks keyboard tabs, and saves screenshots. Set `TEST_URL` to change the browser target.

Recorded evidence is in [reports/verification.md](reports/verification.md), with measured results in [reports/ws-local.json](reports/ws-local.json), [reports/browser.json](reports/browser.json), and [reports/container.json](reports/container.json). Desktop and mobile screenshots are saved alongside those reports.

## Reviewer walkthrough

1. Open the page in two browsers and watch the score and the applied sequence in Ball Feed.
2. Sign up in one browser and open Predict. Pick a run bucket for an open target. It locks at the first delivery, including a wide or no-ball.
3. Leave the second browser offline for several deliveries, reload it, then restore connectivity. Its saved score and cursor recover from PostgreSQL replay.
4. After the predicted over completes, check the points in Your picks and Leaderboard. A correct bucket earns 10 points, an adjacent one earns 3, and the other earns 0. An innings ending mid-over voids that over's picks.
5. Ask who the top scorer is. The answer states its innings or fixture and sequence bound, and counts batter runs separately from extras.
6. With hosted AI configured, post a respectful chat message and verify that both browsers receive it. A moderation outage reports an unavailable state.

## Production container and hosting

The Docker image was built from a clean Linux install and smoke-tested with a fresh database and a server restart. It runs as the `node` user and includes the frontend, server, migrations, and admin script.

```powershell
docker compose build app
docker compose --profile app run --rm app npm run db:migrate
docker compose --profile app up -d --wait app
```

The optional local container profile serves http://localhost:3002 and shares the Compose database. Its environment comes from `.env`. The native server must be stopped first to release simulator ownership. Use `docker compose --profile app stop app` to switch back to the native server.

For a hosted release, deploy the Docker image as one always-running web process with a persistent PostgreSQL service. Set `DATABASE_URL`, a random `JWT_SECRET` of at least 32 characters, `PORT`, and the provider settings as runtime secrets. Run `npm run db:migrate` as the release command before starting the web process. Provision the admin with the documented command through the hosting console.

Route HTTP and WebSocket traffic to the same process. Terminate TLS at the platform proxy, forward WebSocket upgrades for `/ws`, and allow long-lived connections. The browser chooses WSS automatically for HTTPS. Set `TRUST_PROXY_HOPS` to the exact number of trusted forwarding proxies in that deployment so auth and Ask quotas use the client address. Its default is zero for direct local connections. The health route is `/api/health` and reports process health. Check `/api/matches` separately for database availability.

No compatible hosting account is connected for this workspace, so a public reviewer URL, HTTPS/WSS smoke check, and hosted latency measurement remain open. The configured provider was contacted and rejected the request because its credit balance is exhausted. Successful hosted moderation and model responses remain unverified.

## Redis scaling profile

The additional Compose file runs Redis and two app instances at http://localhost:3002 and http://localhost:3003. Stop the native server first, then use the following commands.

```powershell
docker compose -f compose.yaml -f compose.redis.yaml --profile app build app app2
docker compose -f compose.yaml -f compose.redis.yaml --profile app run --rm app npm run db:migrate
docker compose -f compose.yaml -f compose.redis.yaml --profile app up -d --wait app app2
```

Both instances use shared PostgreSQL and Redis. A PostgreSQL advisory lock elects one simulator, commentary/summary worker owner, and ordered outbox relay. Followers retry leadership acquisition and take over when the owner exits. Committed delivery, commentary, chat, leaderboard, and summary changes enqueue their events in the same transaction. The relay publishes pending rows in ID order and marks them delivered afterward. Subscribers deduplicate repeated envelope IDs. Redis interruption leaves pending events in PostgreSQL and forces socket clients to recover their balls, chat history, standings, commentary, and recaps from durable state. Auth, Ask, and chat limits use atomic Redis rolling windows across instances, and quota-dependent writes return 503 while Redis is unavailable.

For native processes, set `REDIS_URL=redis://127.0.0.1:56379` after starting the Compose Redis service. Use a unique `REDIS_NAMESPACE` for each deployment sharing that Redis service. Every instance serving a database must use the same Redis settings and namespace. The default namespace is `krikbuzz`.

```powershell
docker compose -f compose.yaml -f compose.redis.yaml up -d --wait redis
npm.cmd run test:redis
```

The Redis check creates a temporary database and starts two real app processes with an explicitly local HTTP provider test double. It verifies cross-node scores, standings, chat, shared limits, duplicate outbox delivery, Redis stop/start recovery, and leader failover. It stops and restarts only the project's `krikbuzz-redis-1` container. Set `REDIS_TEST_URL` and `REDIS_TEST_CONTAINER` to test another dedicated Redis service. See `reports/redis.json` and `reports/redis-containers.json` for the verified native-process and production-container runs.

To return to the default local server, stop the scaling containers with `docker compose -f compose.yaml -f compose.redis.yaml --profile app stop app app2`, leave `REDIS_URL` empty, and run `npm.cmd start`.

## Design and capacity

PostgreSQL owns delivery order, scoring, prediction locks, and one-time results. Each delivery commits its score snapshot and prediction changes in one transaction. A serialized application queue keeps post-commit publication in the same order. API reads use consistent snapshots, and leaderboard points and watermark come from one database statement.

Sockets subscribe before replay reads, buffer arrivals, replay in bounded batches, and deduplicate against the replay cutoff. Heartbeats and bounded queues disconnect stalled clients. A shared database watermark every five seconds lets clients discover a committed delivery whose publication was interrupted, including the last delivery before a pause. Client state saves the score, feed tail, and contiguous sequence together. Chat merges persisted message IDs and commentary merges by delivery sequence.

At 100,000 fans, connection memory, TLS/proxy limits, and outbound fan-out would need capacity measurements. Reconnect bursts would also amplify replay reads. The required REST replay route returns complete history, so its response size grows over time. Production scaling would need an archival strategy or additional paginated reads while retaining that contract. Provider concurrency is bounded to four calls per process, with at most two commentary and two summary jobs in flight on the worker owner. Auth and Ask quotas are per IP and chat quotas are per account. Those quotas are shared through Redis in the scaling profile.

Innings summaries and the Redis/outbox profile are implemented and verified. Offline scorecards, voice, and push remain later bonus features in the shared plan.
