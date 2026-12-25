# Krikbuzz Live

A live cricket match centre with automatic two-innings exhibitions, delivery replay, over predictions, rankings, moderated chat, and questions grounded in stored match facts. The interface works on phones and desktops.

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

Open http://localhost:3001. Run one application server per database. A database advisory lock enforces simulator ownership. Stop the current server before switching between development, production, and the container profile.

Migrations are atomic and serialized by an advisory lock. Applied filenames are stored in `schema_migrations`. The seed is an exhibition between Coastal XI and Metro XI with fixed original rosters. Fixtures repeat, with sequences and innings IDs increasing across fixture boundaries.

## Accounts and hosted AI

Create fan accounts on the match page. Signup creates a fan, passwords are hashed with Argon2id, and Bearer sessions expire after 12 hours. Admin requests read the current database role. To provision an admin, set `ADMIN_EMAIL`, `ADMIN_PASSWORD` of at least 12 characters, and `ADMIN_NAME` in `.env`, then run the following command. Repeating it updates that account's name, password, and role.

```powershell
npm.cmd run db:provision-admin
```

Configure a hosted provider through `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL`. The adapter expects an OpenAI-compatible Chat Completions endpoint supporting JSON responses. The default base URL is `https://api.openai.com/v1`. Choose a model available to your provider account. Restart the app after changing configuration.

Commentary asks the model for a validated style choice and fills names and numbers from the committed delivery. A bounded background worker persists each result and recovers unfinished work after restart. Provider failures use a factual template. Ask captures a sequence bound, classifies an allowed intent, calculates facts at that bound, and renders server-owned wording. Supported questions have deterministic classification during outages.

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

Database checks create and remove isolated databases using the configured PostgreSQL account, which needs permission to create databases. The contract suite covers auth and roles, extras, strike changes, wickets, chase and fixture rollover, prediction races and awards, replay races, moderation and concurrent limits, pending commentary, and grounded Ask answers.

The WebSocket script uses the running simulator. It measures 12 deliveries for each of 50 clients and disconnects one client for three deliveries before replaying its missed range. Live timing uses `process.hrtime.bigint()` at server broadcast and client receipt on the same host. Replayed deliveries are checked for completeness and excluded from live latency. The script fails on ordering errors, gaps, duplicates, latency of 1 second or more, or cadence above 3 seconds. This timing mode requires the same host. A remote deployment needs a measured clock offset and uncertainty or a separate conservative bound before claiming hosted latency.

The browser script requires installed Google Chrome, which is available in this workspace. It opens two browser contexts, reloads one offline, checks convergence, signs up, makes a prediction and verifies its award, checks Ask against credited batter runs, checks mobile overflow and keyboard tabs, and saves screenshots. Set `TEST_URL` to change the browser target.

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

No compatible hosting account is connected for this workspace, so a public reviewer URL, HTTPS/WSS smoke check, and hosted latency measurement remain open. Provider credentials are also absent, so real hosted moderation and model calls remain unverified.

## Design and capacity

PostgreSQL owns delivery order, scoring, prediction locks, and one-time results. Each delivery commits its score snapshot and prediction changes in one transaction. A serialized application queue keeps post-commit publication in the same order. API reads use consistent snapshots, and leaderboard points and watermark come from one database statement.

Sockets subscribe before replay reads, buffer arrivals, replay in bounded batches, and deduplicate against the replay cutoff. Heartbeats and bounded queues disconnect stalled clients. A shared database watermark every five seconds lets clients discover a committed delivery whose publication was interrupted, including the last delivery before a pause. Client state saves the score, feed tail, and contiguous sequence together. Chat merges persisted message IDs and commentary merges by delivery sequence.

At 100,000 fans, connection memory, TLS/proxy limits, and outbound fan-out would need capacity measurements. Reconnect bursts would also amplify replay reads. The required REST replay route returns complete history, so its response size grows over time. Production scaling would need an archival strategy or additional paginated reads while retaining that contract. Provider concurrency is bounded to four calls, with at most two commentary jobs in flight. Auth and Ask quotas are per IP and chat quotas are per account within the single process.

The shared plan lists optional innings summaries, a Redis/outbox profile for multiple app instances, and later offline, voice, and push features. These extensions remain outside the completed single-process core release.
