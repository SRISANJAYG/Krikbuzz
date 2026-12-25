# Krikbuzz Live shared plan

Build and verify a live cricket match centre for the hiring assessment. The app serves the `demo` match from PostgreSQL, with a default single-process mode and an optional two-instance Redis profile. It includes live scores, replay, over predictions, rankings, moderated chat, grounded Ask, persisted innings recaps, and a responsive lavender interface.

## Work tracker

| Order | Work | Status | Exit condition |
| --- | --- | --- | --- |
| 1 | Bootstrap and PostgreSQL | Complete | Build, health, repeated migrations, demo seed, and isolated admin provisioning checks pass. |
| 2 | Auth, scoring, and predictions | Complete | Scripted extras, wickets, chase, rollover, roles, prediction locking, awards, and container restart checks pass. |
| 3 | WebSocket replay and recovery | Complete | Forced commits before cutoff and during replay pass. Two browsers converge after an offline reload. |
| 4 | Commentary, moderation, and Ask | Complete, live Groq verification passed | Eight real Groq calls pass with zero live fallbacks. Commentary persists and broadcasts. Approved chat returns 201, threats return 422, all four Ask intents match stored facts, and separately simulated outages preserve fallbacks and fail-closed chat. |
| 5 | Match page | Complete | Signup, predictions and awards, Ask, keyboard tabs, desktop and mobile rendering pass in real Chrome. |
| 6 | Release checks and reviewer handoff | Local checks complete, hosting blocked | Build, isolated database, contract, container restart, browser, and 50-client checks pass. Hosted URL and HTTPS/WSS verification need an authorized hosting connection. |
| 7 | Innings summaries | Complete | Three persisted highlights cover score, tied leading batters, and tied highest-scoring overs. Incomplete overs and provider fallback are tested. Recap selector recovers recent innings. |
| 8 | Redis scaling | Complete | Two app processes and two production containers verified. Outbox replay, subscriber deduplication, shared chat quotas, Redis interruption, and leader failover pass. |
| 9 | Purple/lavender redesign | Complete | Larger score and reading text, stronger contrast, matchup heading and navigation, over-grouped feed with key-moment filter, responsive recap selector, and reduced-motion-aware interactions. Browser checks include 320px through desktop layouts. |

Update the tracker in this file as work progresses. Record any blocker, the next action, and links to verification evidence in the handoff section. Mark a phase complete when its exit condition has been verified.

The updated app is running at http://localhost:3001 with Groq and openai/gpt-oss-20b selected. See [README.md](README.md) for provider configuration and [reports/hosted-ai.json](reports/hosted-ai.json) for real-key verification. Provider keys remain server-side. Free-tier background budgets and cached commentary styles preserve interactive capacity. PostgreSQL uses local port 55432 and Redis uses 56379. The scaling profile serves ports 3002 and 3003. A public reviewer demo requires a connected compatible hosting account. Later offline, voice, and push bonuses remain deferred.

## 1. Bootstrap and PostgreSQL

- Use React, TypeScript, and Vite for the client, and TypeScript, Express, `ws`, and `pg` for the server. Use one npm lockfile and share HTTP and socket payload types. Proxy `/api` and `/ws` in development. Serve the production client and both endpoints from Express on one origin.
- Provide PostgreSQL through Docker Compose and support `DATABASE_URL`. Run integration tests on an isolated database using the application migrations. Seed `demo` and fixed rosters idempotently.
- Persist users, fixtures, innings, match state, deliveries, predictions, results, approved chat, and commentary. Keep history and monotonic IDs across fixture rollovers and restarts. Key deliveries by `(match_id, seq)`, innings by `(match_id, innings)`, predictions by `(match_id, innings, over, user_id)`, and results by prediction ID. Index replay, innings stats, settlement, and recent chat reads.
- Normalize emails and enforce uniqueness. Hash passwords with Argon2id and issue expiring Bearer tokens using an established library. Public signup creates fans. Provision admins separately and check their current database role on admin requests. Validate input, bound request bodies and public auth and AI traffic, and keep secrets on the server.

## 2. Required API and scoring behavior

| Endpoint | Contract |
| --- | --- |
| `GET /api/health` | Return exactly `{"status":"ok"}`. |
| `POST /api/auth/signup` | Accept `{email,password,name}` and return `{token,user}`. |
| `POST /api/auth/login` | Accept `{email,password}` and return `{token,user}`. |
| `GET /api/matches` | Return a public list containing `demo`, score, fixture, innings, `lastSeq`, and available prediction targets. |
| `GET /api/matches/:id/balls?since=<seq>` | Return public `{balls:[...]}` with every committed ball after the cursor, oldest first. Validate the cursor as a nonnegative safe integer. |
| `WebSocket /ws?matchId=<id>&since=<seq>` | Replay and stream balls publicly. Every ball has top-level `type: "ball"` and integer `seq`. Use separate events for commentary, chat, and standings. |
| `POST /api/matches/:id/predictions` | Require auth. Accept `{innings,over,bucket}` with `"0-5"`, `"6-10"`, or `"11+"`. Return a conflict for duplicate or closed picks. |
| `GET /api/matches/:id/leaderboard` | Return public standings from persisted points with a watermark that lets clients ignore stale responses. |
| `GET /api/matches/:id/summaries` | Return the latest four persisted innings recaps with three factual highlights each. |
| `POST /api/matches/:id/chat` | Require auth and accept `{text}`. Return 422 for blocked content, 429 for the sixth attempt in a rolling ten-second window, and 503 when moderation is unavailable or invalid. |
| `POST /api/matches/:id/ask` | Accept public `{question}` within a bounded quota and return `{answer}`. Cover score, run rate, top scorer, and recent deliveries. |
| `POST /api/matches/:id/simulate` | Require an admin and enqueue one immediate delivery through the timer's serialized path. Return 401 without credentials and 403 for a signed-in fan. |

Add supporting reads as needed for saved picks, recent chat, and commentary recovery. Verify duplicate emails, invalid credentials, and token expiry.

- Run one simulator, aiming for roughly two seconds between deliveries and at most three seconds during a healthy run. Loop two innings per fixture with a four-over cap. Handle all-out, successful chases, and ties. Keep the final score visible until the next delivery starts a new innings or fixture. Inject a clock and scripted deliveries in tests.
- Allocate `seq` under the match row lock so a rollback leaves no committed gap. Store batter runs, extras, wicket details, legal-ball status, and the resulting score with each delivery. Wides and no-balls count toward team and over totals without consuming a legal ball. Credit no-ball bat runs to the batter. Derive overs from quotient and remainder by six. Run rate is `runs × 6 / legalBalls` once a legal ball exists. Cover striking and dismissals for emitted delivery types.
- Use 1-based over numbers and innings IDs that continue across fixtures. Open over `N + 1` from the first recorded delivery of over `N` through the end of that over, if the next over is scheduled. Seed a usable voting window for the demo's first over and expose later innings' opening-over targets before the first delivery. Label overlapping targets by innings and over.
- Lock a target at its first recorded delivery, including a wide or no-ball. Validate picks under the same match row lock. Commit score, delivery, prediction status, and results together, then broadcast. After six legal balls, settle from total team runs in the over, including extras. Award 10 for the exact bucket, 3 for an adjacent bucket, and 0 otherwise. Void incomplete overs and unused targets for the innings when it ends. A sixth legal delivery that ends an innings settles normally. Store each result once and publish updated standings.

## 3. WebSocket replay and recovery

1. Subscribe the socket to the match before awaiting the first replay read. Buffer arrivals while reading the committed cutoff and replaying `since < seq <= cutoff` in ascending batches.
2. Drain buffered balls in order, deduplicate by sequence, and switch to live delivery without an asynchronous gap. Bound replay buffers, apply slow-client backpressure, and use heartbeats. Keep the producer off the replay path.
3. Apply contiguous balls once. Save each match's last applied sequence with the corresponding score and feed tail. Use the match watermark to replay a recent tail on first visit. Reconnect from the last applied sequence after reload, disconnect, or a gap. Document how a missed post-commit publication triggers recovery, including when it is the latest committed ball. Use PostgreSQL for recovery and avoid per-client polling on the normal live path.
4. Merge chat history and live updates by persisted message ID and use versioned leaderboard updates. Merge commentary by ball sequence without advancing the delivery cursor. Handle commentary arriving before its ball. On reconnect, retrieve any missing commentary for balls still visible in the feed. Guard against stale HTTP snapshots overwriting newer socket state.

## 4. Commentary, moderation, and Ask

- Configure the hosted provider with a server-side endpoint, model, and secret. Enforce deadlines, schema validation, and bounded concurrency. Use an explicit deterministic test stub for success, timeout, outage, and malformed responses.
- Persist and publish balls without waiting for AI. Use a durable pending state and a bounded worker to request one line of commentary from committed delivery facts. Fill factual values on the server using approved wording or templates. Persist commentary before broadcasting it, resume pending work after restart, and use a factual fallback if the provider fails. Record fallback usage during verification.
- Reserve a chat slot before calling moderation. Count accepted, rejected, and failed attempts in the rolling window. Persist and publish approved messages after commit. Keep the test stub out of the reviewer deployment.
- For Ask, capture the fixture, innings, and sequence watermark before provider classification. Accept only supported intents and scopes, compute facts from PostgreSQL at that bound, and render answers from server-owned templates. Count credited batter runs and name every tied leader. Default to the visible innings, support explicit current-fixture scope where applicable, and state the scope in the answer. Clarify ambiguous requests and report unsupported or unavailable facts. Use deterministic intent matching for supported common questions during provider failure.

## 5. Match page

- Build an original, mobile-first Krikbuzz Live interface. Prioritize team names, score, overs, run rate, fixture context, latest delivery, and connection state. Keep delivery sequences internal to recovery; the user's later UI review supersedes the earlier visible-sequence walkthrough requirement.
- Connect Ball Feed, Predict, Leaderboard, Chat, and Ask to the real backend. Keep public features usable as a guest. Provide inline signup and login and preserve the selected view. Show prediction targets and open, accepted, locked, settled, or void status. Restore recorded picks after reload or sign-in on another device and show clear feedback if voting closes during submission.
- Cover loading, empty, error, and reconnecting states. Check keyboard operation, visible focus, input labels, tap targets, contrast, and accessible announcements for significant changes. Verify both phone and desktop layouts against the running app.

## 6. Release checks and reviewer handoff

| Check | Completion evidence |
| --- | --- |
| HTTP, WebSocket, and persistence | Verify contract, payloads, roles, and restart continuity for users, sequences, score, innings, picks, results, chat, and pending commentary. |
| Cricket and predictions | Script wides, no-balls with bat runs, wickets, chase, ties, rollover, and run rate. Cover bucket boundaries, first-over voting, duplicates, partial-over voids, and one-time results. Race a pick against the first wide and check the outcome against commit order. |
| Replay and reconnect | Commit between socket registration and cutoff, then commit during replay. Verify ordered, duplicate-free delivery. Disconnect and reload a browser, then compare its recovered score and sequence with a continuously connected browser. |
| Moderation, commentary, and Ask | Verify allow, block, failure, window boundaries, and concurrent submissions. Check rejected chat stays out of storage and sockets. Stall the provider and confirm the match continues. Verify late and fallback commentary, as well as Ask facts, ties, scope, and unavailable data. |
| 50-client WebSocket test | Establish a shared live sequence range. Fail on any missed, duplicated, or reordered ball, or any measured live delivery at or above 1 second. Verify reconnect from the last applied cursor. Report sample count, p50, p95, p99, max, gaps, cadence, and separate reconnect catch-up time. For a same-host run, compare server broadcast and client receipt on the same clock. |
| Hosted reviewer check | When an authorized reviewer URL is available, smoke-test HTTPS, WSS, demo ticking, guest access, hosted moderation, and Ask. Run the WebSocket test against the reviewer URL, using synchronized clocks with known uncertainty or a documented conservative latency bound. Record method and environment. Mark inconclusive results explicitly. |
| Two-browser walkthrough | Start a reproducible fixture with an early completed over. Disconnect one browser for several balls and show both converge. Submit a pick, observe it lock and settle, then ask for the top scorer and cross-check stored runs. Explain likely limits at 100,000 connected fans, including socket memory, outbound bandwidth, reconnect bursts, database replay load, and AI quotas. |

Deliver migrations, a lockfile, `.env.example`, repeatable scripts, and a README with Windows-friendly setup, admin provisioning, provider configuration, tests, and hosting. Cover production secrets, migrations, WebSocket upgrades over TLS, and a hosting process that keeps the simulator running. Leave readable commits if local Git access permits during implementation.

Verify the documented flow from a clean checkout or equivalent isolated setup. Run `npm ci`, `docker compose up -d db`, `npm run db:migrate`, `npm run db:provision-admin`, and `npm run dev`. Run `npm test`, `npm run test:ws -- --clients 50`, and `npm run build`, then smoke-test `npm start`.

### Handoff record

| Item | Current record |
| --- | --- |
| Latest verified build and test commands | Build, thirteen unit checks, fifteen integration checks, isolated database provisioning, and the expanded browser walkthrough pass. Scorecard checks cover extras, maidens, partnerships, and legacy snapshots. The bounded-clock 50-client mode passes locally. Earlier Redis and real-key evidence remains in reports. |
| Local preview and 50-client measurements | http://localhost:3001. The recorded 50-client range contains 12 deliveries per client and 597 live samples. p50 0.6135 ms, p95 1.1073 ms, p99 1.2475 ms, max 1.33 ms. Zero gaps, duplicates, or reorders. Reconnect catch-up 16 ms. Shared monotonic timing on one Windows host. See reports/ws-local.json. |
| Hosted provider checks and reviewer URL | Groq real-key checks pass in an isolated database and on the running preview. The API key is excluded from Git, frontend artifacts, and public responses. Public hosting, HTTPS/WSS, and hosted latency remain unverified. |
| Credential replacement | Replacement Groq key selected from the ignored .env file. All live-provider checks pass again. Previous-key revocation remains unverified. |
| Next action | Keep deployment last, as requested. The user should revoke the older exposed key in the provider console. Complete any remaining sustained-load checks before public deployment and hosted verification. |

Use the shared plan during implementation and verification in one builder thread. The planned builder model is 6.2 Sol Extra High. Once the application is runnable, the planned focused review uses 6.1 Medium and starts with the README and recorded evidence. Rerun relevant checks for small fixes. For larger findings, record the failing behavior, reproduction steps, and affected files. Close the handoff with verified passes, failures, open checks, material decisions, and links to evidence.

## Extension status

1. Completed the asynchronous three-highlight summary, with persisted facts, ties, partial-over labels, deterministic fallback, and a recap selector.
2. Completed the two-instance Redis profile. PostgreSQL elects one simulator and relay. Transactional outbox events fan out through Redis, subscribers deduplicate retries, and rolling quotas are shared atomically. Redis interruption, reconnect convergence, cross-node chat and standings, and leader failover are verified.
3. Consider offline scorecards, voice Ask, and wicket push after the required demo is stable. Mark cached public scorecards as stale when offline.

## Scorecard and UI review completion

- Added batter boundaries and strike rate, partnership runs/balls, current bowler O/M/R/W/Econ, and the last wicket in the hero card. The simulator uses a deterministic bowling rotation. Historical bowler assignment is inferred using that rule; old snapshots are enriched only from deliveries at or before their own sequence.
- Darkened muted labels, brightened hero text and ordinary ball pills, and added matching teal/gold/rose outcomes to both ball displays. Recap headings identify previous fixtures. Removed visible feed event IDs and duplicate Live indicators, added the active navigation state, over separators, and row hover feedback. Reduced motion disables the status pulse.
- Verified live figures, text contrast, navigation, reduced motion, responsive batting tables, replay, predictions, and grounded Ask in Chrome. Saved final screenshots and checks in reports/browser.json, reports/desktop.png, and reports/mobile.png.
- Deployment remains last. Public HTTPS/WSS, hosted latency, sustained free-tier capacity, and old-key revocation remain unverified. The current UI work does not require a new key or a database migration.

## Submission preparation

- Received the complete original Krikbuzz brief. Required HTTP/WebSocket endpoint names match the implementation. The brief contains no required named AI tools. Added the M1–M7/G1–G2 audit in REQUIREMENTS.md.
- Added ARCHITECTURE.md with component/data-model diagrams and trade-offs, AI_USAGE.md with development/runtime disclosure, explicit README feature status and test-login instructions, and SUBMISSION.md with the three-line description and release gates.
- Added a repeatable current-file/Git-history credential audit and public repository checks. GitHub API confirms https://github.com/SRISANJAYG/Krikbuzz is public, created 25 December 2026 at 12:10:22 UTC, after the required unlock. Published the audited release to main. GitHub CI run 51784360889 passed the clean Linux install, thirteen unit checks, database setup, fifteen integration checks, production build and submission audit.
- Added GitHub CI, a reviewed but not provisioned Render deployment template, and a configurable Docker health-check port. The template uses paid persistent resources; no charges or resources have been authorized or created.
- Added /api/time and conservative clock-calibrated remote WebSocket test support. Its local 50-client run passes with 597 live samples, maximum upper bound 28ms including uncertainty, zero gaps/duplicates/reorders, and 13ms reconnect catch-up. This validates the test mode locally; hosted measurements remain pending.
- Awaiting the owner's hosting account selection and approval of any provider charges. Public deployment, incognito/restart/AI checks, hosted fan-out measurement, continued availability through 31 January 2027, old-key revocation and the owner's personal declaration remain open.
