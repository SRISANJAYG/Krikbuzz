# Verification

The application was verified locally and on [the free public deployment](https://krikbuzz-live-sglv.onrender.com). [Submission checklist](../SUBMISSION.md)

## Hosted verification — 25 December 2026

Runtime commit `ed09742301de4ddd7b04ea0364b5cec2f1f27f26` runs on Render Free with Supabase PostgreSQL and Groq `openai/gpt-oss-120b`. Secrets remain server-side. Supabase certificate and hostname verification are enabled using its bundled public root CA.

- [Hosted smoke checks](hosted-smoke.json): guest health/score/replay, signup/login, fan role enforcement, real safe-chat approval (201), abusive-chat rejection (422), grounded Ask checked against its cited stored delivery, provider commentary, prediction acceptance and duplicate rejection, exact settlement, leaderboard, and persistence across redeployment passed.
- Earlier hosted 50-client checks passed; the retained [25 December follow-up report](ws-hosted.json) measured a 239 ms maximum latency bound and 2.695 s maximum ball interval. The final-runtime cloud check below supersedes these measurements.
- Chrome displayed the public live feed, recaps, and a grounded guest Ask answer. At 390×844, document width was 375 px with no horizontal overflow. These were normal Chrome and unauthenticated HTTP checks; a literal incognito-window walkthrough is not recorded.
- [Local deployment handover check](handover-local.json): two processes shared an isolated database; the replacement served health while returning retryable application 503s, then acquired leadership and continued ordered persisted delivery after the first stopped. Render subsequently completed this handover with the old database history retained.
- Build, 16 unit tests and 17 integration tests passed after the deployment changes. The first hosted run had a 3.022 s cadence gap; subtracting database work from the scheduler delay fixed the measured regression. The targeted public repository/history audit passed. [Audit](submission-audit.json)

Limits: GPT-OSS 20B returned an actual daily-quota 429 before the deployment switched to available GPT-OSS 120B capacity. Finite free quotas still limit all hosted AI; chat returns 503 when moderation is unavailable. Render idle sleep prevents an always-live guarantee. Availability/capacity through 31 January, positive hosted admin simulation, actual incognito testing and exposed database-password rotation remain unverified or owner actions. The old exposed Groq key was subsequently revoked with owner approval. Optional Redis scaling was verified locally, not deployed.

## Local verification

The free-tier follow-up added lossless archival and traffic reductions. All 19 integration tests passed, including full/bounded archived replay, integrity failures and cache invalidation after a second writer. The final two-minute local capacity sample included seeded old-fixture archival and 46 new deliveries. Extrapolated 31-day traffic was about 2.92 GB toward PostgreSQL and 3.66 GB from it, before TLS, users and real provider calls. These are separate hosting/database traffic directions, not a guaranteed bill or a load test. [Reproducible measurement](capacity-local.json)

The first GitHub cloud availability check [passed](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51827263544). Its five-minute schedule sends no requests after 31 January 2027, 23:59 IST. The old exposed Groq key was revoked with owner approval. A hosted read-only SQL check observed five archives retaining 259 deliveries in 14,148 compressed bytes; full HTTP and WebSocket history replay passed. [Hosted archive evidence](hosted-archives.json)

Final runtime `3b0fd108e55169c2fe6fabbba65906a01c954b74` deployed successfully on 26 December. [CI passed](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51923399244). Signup/login, fan rejection from admin simulation, Ask matched against its stored score, real safe-chat approval (201) and abuse blocking (422) passed again. An actual Chrome Incognito window displayed the live score and subsequent deliveries without a hosting login. [Final hosted results](hosted-final.json)

Monitoring follow-up: the two observed scheduled GitHub runs were at 22:55 UTC on 25 December and 02:45 UTC on 26 December, despite a five-minute cron. They succeeded but are too widely spaced to prevent Render sleep reliably. After owner account creation, UptimeRobot monitor `805166958` was verified on 26 December 2026: HTTP/S URL `https://krikbuzz-live-sglv.onrender.com/api/matches`, current status Up, checked every 5m, first successful check visible, no incidents. The account showed 1 of 50 monitors; no paid upgrade was selected. The monitor stays active until the owner pauses it. GitHub Actions is retained as a functional smoke check, not treated as proof of always-on hosting. Database password rotation and positive hosted admin simulation remain unverified; personal submission declarations remain the owner's responsibility.

The final runtime passed the independent Linux cloud [50-client acceptance workflow](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51924327166) on 26 December at 08:52 UTC. Each client received 12 deliveries; 597 live latency samples had conservative upper bounds p50 198 ms, p95 212 ms, p99 215 ms and maximum 218 ms. Maximum ball interval was 2.694 s; reconnect catch-up took 993 ms with zero gaps, duplicates or reorders. [Raw cloud report](ws-cloud.json). Two preceding Windows-to-host runs were inconclusive because their clock uncertainty changed beyond the allowed 25 ms; the measurement guard was retained. These short runs establish observed performance, not future uptime or capacity at 100,000 fans.

Before database password rotation, the production build (including TypeScript checking), all 16 unit tests and public submission audit passed again on 26 December at 09:07 UTC. The audit found no configured credentials or supported secret patterns in 86 working files and 264 historical blobs. Post-rotation database reconnect and hosted checks remain pending until the owner completes the credential change and Render secret update.

The local application review ran on Windows with Node.js 24, PostgreSQL 17, and Chrome.

| Check | Result and evidence |
| --- | --- |
| Unit, database, and integration tests | 16 unit tests and 17 integration tests passed. Database tests passed for migration, demo seeding, and admin provisioning. Migration 004 was applied and rerun on the existing local database. |
| Build and Compose | TypeScript and Vite production build passed. The combined Compose configuration validated, and `docker build -t krikbuzz:cleanup-check .` built the Linux production image from the cleaned checkout. |
| Opening picks, replay, and AI concurrency | Integration tests cover opening picks across two fixture boundaries, locking on a wide, settlement after six legal balls, replay races, live ball delivery while moderation waits, and an Ask answer bounded to its original fixture across rollover. |
| Desktop and mobile | Chrome checks covered keyboard navigation, responsiveness, scorecard contrast, pick history after reload, reconnect convergence, and late commentary. A separate 320px check found no overflow in the prediction cards. [Browser results](browser.json), [desktop](desktop.png), [mobile](mobile.png). |
| 50-client WebSocket run | 12 deliveries per client and 597 live samples. p50 0.74 ms, p95 1.25 ms, p99 1.86 ms, and max 1.95 ms. Maximum cadence interval 2.04 s. Reconnect caught up in 20 ms with zero gaps, duplicates, or reorders. [Same-host measurements](ws-local.json). |
| Optional Redis profile | Two-node check passed for ordered delivery, predictions, shared chat quotas, duplicate-envelope suppression, outage recovery, and leader failover. The provider was a local test double. [Redis results](redis.json). |
| Real Groq and fallback | Eight real calls passed, including ten validated lines in one commentary batch, chat approval and blocking, recaps, and four Ask intents. The final completion caps passed commentary, moderation, and recaps before an upstream 429. Ask stayed grounded through fallback. A full real-provider rerun with the final caps depends on quota. [Successful run](hosted-ai.json), [quota-limited rerun](hosted-ai-latest-attempt.json). |
| Submission audit | Required documents and README sections passed. The targeted scan found no configured credentials or matching provider-key patterns across 71 working files and 165 historical blobs. All 24 local Markdown links and anchors resolved. [Local audit](submission-audit.json). |

Earlier local container checks verified a non-root Linux image, PostgreSQL state across restart, native Argon2, and a health check on the configured port. The earlier Redis container smoke test served the app and delivered matching snapshots on both nodes. A prior bounded-clock run on localhost recorded a 28 ms maximum upper bound including clock uncertainty. Those checks were local.

Run the commands in the [README](../README.md#test-and-maintain) to reproduce the checks. Provider credentials belong in the ignored local environment or host secrets.
