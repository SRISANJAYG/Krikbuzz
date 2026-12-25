# Local verification record

Verified on 25 December 2026 using Windows, Node.js 24.10.0, PostgreSQL 17 in Docker, and Google Chrome. The production image was also built and run on Linux through Docker Desktop.

| Command or check | Result |
| --- | --- |
| `npm.cmd run env:init` | Preserves the existing environment. A new setup generates a random signing secret. |
| `npm.cmd run db:migrate` twice | Both application migrations applied successfully. Repeating the command succeeds. |
| `npm.cmd test` | Three checks pass for health, bucket boundaries and adjacent awards, and rolling-window limits. |
| `npm.cmd run test:db` | Isolated schema, repeated migrations, demo seeding, and repeated admin provisioning pass. |
| `npm.cmd run test:integration` | Eleven checks pass for API roles and expiry, extras, predictions, chase and rollover, sixth-ball settlement, reconnect replay, forced replay races, moderation privacy, concurrent limits, grounded Ask, and pending commentary. |
| `npm.cmd run build` | Strict TypeScript checking and Vite production compilation pass. |
| `npm.cmd run dev` | Vite page, API proxy, and WebSocket proxy pass at port 5173. |
| `npm.cmd run test:browser` | Two Chrome contexts pass the recorded walkthrough. Desktop and phone layouts have no horizontal page overflow. No page JavaScript errors. |
| `npm.cmd run test:ws -- --clients 50` | Twelve deliveries per client arrive in order with no gaps or duplicates. One client disconnects for three deliveries and recovers. |
| `docker compose build app` | A clean Linux install and production build pass. |
| Isolated production container | Frontend, health, native password hashing, signup, prediction submission, Ask, and persistence across restart pass. The test container and its database were removed afterward. |

The final browser walkthrough recorded a real prediction for innings 15, over 2. Its 8 runs placed it in the `6-10` bucket, and a `6-10` pick earned the correct award of 10 points. The offline browser resumed its stored cursor from 337 and caught up to 340. The Ask answer agreed with batter runs at its stated sequence bound. An earlier walkthrough also verified a 3-point adjacent award. See [browser.json](browser.json), [desktop.png](desktop.png), and [mobile.png](mobile.png).

The 50-client run used shared sequences 175–186 and 597 live samples. Local latency was p50 0.5962 ms, p95 1.0619 ms, p99 1.3511 ms, and maximum 1.4501 ms. Simulator intervals ranged from 2019.17 to 2037.95 ms. Reconnect catch-up took 13 ms. Timing uses the shared monotonic clock on one Windows host. An earlier wall-clock run was invalidated by a negative timing sample, and the recorded final run uses monotonic timing. See [ws-local.json](ws-local.json).

The production container restart retained the user session and prediction, resumed its sequence, retained every prior delivery, and returned a score matching its stored delivery snapshot. See [container.json](container.json).

Live provider credentials are absent. Local commentary uses factual fallback wording, and supported Ask questions use deterministic intent matching with stored facts. Integration checks exercise injected provider success and failures. Hosted moderation and actual model responses remain unverified, and the local chat view reports that moderation is unavailable.

A compatible hosting account is not connected. The public reviewer URL, HTTPS/WSS checks, and hosted latency measurements remain open. The optional summaries, Redis/outbox deployment, offline scorecards, voice, and push extensions remain deferred in PLAN.md.
