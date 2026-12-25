# Local verification record

Verified on 25 December 2026 using Windows, Node.js 24.10.0, PostgreSQL 17 in Docker, and Google Chrome. The production image was also built and run on Linux through Docker Desktop.

| Command or check | Result |
| --- | --- |
| `npm.cmd run env:init` | Preserves the existing environment. A new setup generates a random signing secret. |
| `npm.cmd run db:migrate` twice | Both application migrations applied successfully. Repeating the command succeeds. |
| `npm.cmd test` | Thirteen checks pass, including clock-offset bounds and invalid calibration rejection, scorecard boundaries, partnerships, bowling rotation, maidens and extras, plus provider configuration, budgets, and recovery. |
| `npm.cmd run test:db` | Isolated schema, repeated migrations, demo seeding, and repeated admin provisioning pass. |
| `npm.cmd run test:integration` | Fifteen checks pass, including live scorecard figures and sequence-bounded upgrades of legacy replay snapshots, the existing contract, summaries, fallbacks, and atomic outbox rollback. |
| `npm.cmd run build` | Strict TypeScript checking and Vite production compilation pass. |
| `npm.cmd run dev` | Vite page, API proxy, and WebSocket proxy pass at port 5173. |
| `npm.cmd run test:browser` | Two Chrome contexts pass the recorded walkthrough. Desktop and phone layouts have no horizontal page overflow. No page JavaScript errors. |
| `npm.cmd run test:ws -- --clients 50` | Twelve deliveries per client arrive in order with no gaps or duplicates. One client disconnects for three deliveries and recovers. |
| `docker compose build app` | A clean Linux install and production build pass. |
| Isolated production container | Frontend, health, native password hashing, signup, prediction submission, Ask, and persistence across restart pass. The test container and its database were removed afterward. |
| `npm.cmd run test:redis` | Two real processes share scores, standings, approved chat, and atomic quotas. Duplicate envelopes, Redis stop/start, durable recovery, and simulator/relay failover pass. |
| Production Redis Compose profile | Both app containers are healthy, serve the redesigned interface, receive six matching live snapshots, and expose persisted recaps. |
| `npm.cmd run verify:ai` | Eight real Groq requests pass with zero live fallbacks. Normal HTTP routes, PostgreSQL, and WebSockets verify commentary, moderated chat, summary ordering, and all four grounded Ask intents. A separate deliberate transport outage verifies fallback behavior. See reports/hosted-ai.json. |
| Running preview | Groq is selected on port 3001. Respectful chat returns 201 and reaches a live socket, a threat returns 422, and Ask matches its stored score snapshot. See reports/live-runtime.json. |

The browser walkthrough verifies a real signup, prediction submission and award, and an Ask answer checked against batter runs at its stated bound. It reloads a phone-sized browser offline and compares its recovered score against a continuously connected desktop browser. The refined lavender design uses larger reading text and score typography, a stronger contrast hierarchy, and deliveries grouped by over with an all-deliveries/key-moments filter. Checks cover 320px, 390px, 768px, and desktop widths. Feed and recap copy is at least 13px with tested contrast above 4.5:1 against white. Screenshots disable transitions so they capture the selected tab's final state. See [browser.json](browser.json), [desktop.png](desktop.png), and [mobile.png](mobile.png).

The latest 50-client run used shared sequences 4793–4804 and 597 live samples. Local latency was p50 0.6135 ms, p95 1.1073 ms, p99 1.2475 ms, and maximum 1.33 ms. Simulator intervals ranged from 2024.90 to 2040.49 ms. Reconnect catch-up took 16 ms. Timing uses the shared monotonic clock on one Windows host in the default single-process mode. An earlier wall-clock run was invalidated by a negative timing sample. See [ws-local.json](ws-local.json).

The scorecard review adds current bowling O/M/R/W/Econ, batter 4s/6s/SR, partnership runs/balls, and last-wicket context. The simulator assigns a deterministic bowler per over from the final five fielders; this same assignment is inferred for pre-existing deliveries. No migration is needed. White-card labels and hero labels/chips pass 4.5:1 text contrast, with a measured minimum of 6.03:1 in the expanded audit. Browser checks verify live bowling figures against the saved match snapshot, previous-fixture recap headings, active navigation, reduced-motion behavior, and absence of duplicate Live badges and visible event IDs in the feed. Batting tables fit 320px, 390px, 768px, 820px, 1024px, and 1280px widths; desktop also runs at 1440px. Prior production-image, Redis, and hosted-provider reports predate this UI patch and were not rerun for it.

The production container restart retained the user session and prediction, resumed its sequence, retained every prior delivery, and returned a score matching its stored delivery snapshot. See [container.json](container.json).

Real Groq verification used openai/gpt-oss-20b with the supplied API key. It passed commentary persistence, REST replay and socket delivery, approved and blocked chat, summary ordering, and score, run-rate, top-scorer, and recent-delivery Ask classifications. Live calls used zero fallbacks. Two fallback paths were exercised separately with an explicit transport failure. The verification database was removed afterward. A separate check passed against the normally running preview.

Keys remain in the ignored server environment. A scan of three frontend text artifacts and checks against public capability and environment-file responses found neither configured provider key. The report includes provider name, model, and endpoint origin and omits secrets and raw provider error bodies. The replacement key was selected from .env and passed the full live-provider checks again. Revocation of the older key shared in chat remains unverified because it is still listed in the supplied console screenshot.

The Redis check uses an explicit local HTTP provider test double, and its success verifies adapter wiring and shared infrastructure. The recorded Redis interruption retained five pending outbox events, and both clients recovered without sequence errors. Killing the elected process transferred simulator and relay ownership to the survivor. See [redis.json](redis.json). The two production containers additionally passed a shared live range and recap read. See [redis-containers.json](redis-containers.json).

A compatible hosting account is not connected. The public reviewer URL, HTTPS/WSS checks, hosted latency measurements, and public multi-instance live-provider load remain unverified. Long-running free-tier availability depends on account quotas. Innings recaps and Redis scaling are implemented. Offline scorecards, voice, and push remain later bonus features in PLAN.md.

## Submission preparation checks

The original brief has been compared with all required endpoint names and M1–M7/G1–G2 requirements in REQUIREMENTS.md. Architecture diagrams, data model, trade-offs, reviewer login instructions, feature status, development/runtime AI usage disclosure and a submission description are included.

`npm.cmd run check:submission -- --check-public` passes local document checks and a targeted scan of working files and reachable historical blobs. It confirms the selected GitHub repository is public and was created after the required unlock time. The audit never emits credential values. See [submission-audit.json](submission-audit.json). The release is pushed to main; [GitHub CI run 51784360889](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51784360889) passes Linux install, unit tests, isolated database checks, integration tests, build and the submission audit. See [github-release.json](github-release.json).

`npm.cmd run test:ws -- --clients 50 --timing bounded-wall --output reports/ws-clock-local.json` passes locally. Twenty uncached clock samples bound offset, with a 25ms drift allowance. All 597 live samples have a conservative upper bound below one second (maximum 28ms), with no gaps, duplicates or reorders and 13ms reconnect catch-up. See [ws-clock-local.json](ws-clock-local.json). This exercises remote-capable timing locally and does not establish public-host latency. The new clock route does not alter the required health response.

The final Docker build includes the current scorecard UI and a health check that respects PORT. A Linux-container smoke test at PORT=10000 passes native Argon2 hashing/verification, the exact health response, and the uncached clock endpoint. See [release-image.json](release-image.json). The Render configuration is prepared but not provider-validated or provisioned. Hosting account access and approval of charges are still required before the public release.
