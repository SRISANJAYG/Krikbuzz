# Local verification record

Verified on 25 December 2026 using Windows, Node.js 24.10.0, PostgreSQL 17 in Docker, and Google Chrome. The production image was also built and run on Linux through Docker Desktop.

| Command or check | Result |
| --- | --- |
| `npm.cmd run env:init` | Preserves the existing environment. A new setup generates a random signing secret. |
| `npm.cmd run db:migrate` twice | Both application migrations applied successfully. Repeating the command succeeds. |
| `npm.cmd test` | Four checks pass for health, bucket boundaries and adjacent awards, rolling-window limits, and safe provider quota diagnostics with paused retries. |
| `npm.cmd run test:db` | Isolated schema, repeated migrations, demo seeding, and repeated admin provisioning pass. |
| `npm.cmd run test:integration` | Fourteen checks pass for the existing contract, summaries with ties and partial overs, persisted fallback, and atomic outbox rollback. |
| `npm.cmd run build` | Strict TypeScript checking and Vite production compilation pass. |
| `npm.cmd run dev` | Vite page, API proxy, and WebSocket proxy pass at port 5173. |
| `npm.cmd run test:browser` | Two Chrome contexts pass the recorded walkthrough. Desktop and phone layouts have no horizontal page overflow. No page JavaScript errors. |
| `npm.cmd run test:ws -- --clients 50` | Twelve deliveries per client arrive in order with no gaps or duplicates. One client disconnects for three deliveries and recovers. |
| `docker compose build app` | A clean Linux install and production build pass. |
| Isolated production container | Frontend, health, native password hashing, signup, prediction submission, Ask, and persistence across restart pass. The test container and its database were removed afterward. |
| `npm.cmd run test:redis` | Two real processes share scores, standings, approved chat, and atomic quotas. Duplicate envelopes, Redis stop/start, durable recovery, and simulator/relay failover pass. |
| Production Redis Compose profile | Both app containers are healthy, serve the redesigned interface, receive six matching live snapshots, and expose persisted recaps. |
| `npm.cmd run verify:ai` | A live request returned HTTP 429 with credit_balance_exhausted. Provider credentials are configured. Successful hosted responses remain blocked by the account balance. See reports/hosted-ai.json. |

The browser walkthrough verifies a real signup, prediction submission and award, and an Ask answer checked against batter runs at its stated bound. It reloads a phone-sized browser offline and compares its recovered score against a continuously connected desktop browser. The refined lavender design uses larger reading text and score typography, a stronger contrast hierarchy, and deliveries grouped by over with an all-deliveries/key-moments filter. Checks cover 320px, 390px, 768px, and desktop widths. Feed and recap copy is at least 13px with tested contrast above 4.5:1 against white. Screenshots disable transitions so they capture the selected tab's final state. See [browser.json](browser.json), [desktop.png](desktop.png), and [mobile.png](mobile.png).

The latest 50-client run used shared sequences 1147–1158 and 597 live samples. Local latency was p50 1.3108 ms, p95 2.9101 ms, p99 3.1134 ms, and maximum 3.4693 ms. Simulator intervals ranged from 2040.53 to 2099.00 ms. Reconnect catch-up took 23 ms. Timing uses the shared monotonic clock on one Windows host in the default single-process mode. An earlier wall-clock run was invalidated by a negative timing sample. See [ws-local.json](ws-local.json).

The production container restart retained the user session and prediction, resumed its sequence, retained every prior delivery, and returned a score matching its stored delivery snapshot. See [container.json](container.json).

The configured key and model were used for a live provider check. The provider returned HTTP 429 with credit_balance_exhausted. Diagnostics retain the status and code while omitting credentials and the raw provider body. Billing failures pause further automatic requests until restart. Local commentary uses factual fallback wording, and supported Ask questions use deterministic intent matching with stored facts. Hosted moderation and successful model responses remain unverified. The provider documents the error as a depleted balance requiring a billing check. [Official error guidance](https://developers.openai.com/api/docs/guides/error-codes)

The Redis check uses an explicit local HTTP provider test double, and its success verifies adapter wiring and shared infrastructure. The recorded Redis interruption retained five pending outbox events, and both clients recovered without sequence errors. Killing the elected process transferred simulator and relay ownership to the survivor. See [redis.json](redis.json). The two production containers additionally passed a shared live range and recap read. See [redis-containers.json](redis-containers.json).

A compatible hosting account is not connected. The public reviewer URL, HTTPS/WSS checks, and hosted latency measurements remain open. Innings recaps and Redis scaling are implemented. Offline scorecards, voice, and push remain later bonus features in PLAN.md.
