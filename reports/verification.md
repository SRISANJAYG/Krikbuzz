# Local verification

The local application review ran on Windows with Node.js 24, PostgreSQL 17, and Chrome. Public deployment, HTTPS/WSS, and remote fan-out checks remain pending. [Submission checklist](../SUBMISSION.md)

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

Run the commands in the [README](../README.md#test-and-maintain) to reproduce the checks. The former Groq key's revocation remains unverified. Provider credentials belong in the ignored local environment or host secrets.
