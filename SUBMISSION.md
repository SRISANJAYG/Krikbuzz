# Submission packet

## Form values

GitHub repository [SRISANJAYG/Krikbuzz](https://github.com/SRISANJAYG/Krikbuzz)

Live solution: [Krikbuzz Live](https://krikbuzz-live-sglv.onrender.com).

Three-line project description (under 600 characters)

```text
Krikbuzz Live is a mobile-first cricket match centre with live scores, replay, predictions, rankings and AI-moderated chat.
Built with React, TypeScript, Express, PostgreSQL and WebSockets, with Groq-powered grounded Ask and commentary, plus optional Redis scaling.
Next I would measure large-scale fan-out and add an offline scorecard, wicket notifications and voice Ask.
```

## Final checklist

- [x] GitHub repository was confirmed public and created on 25 December 2026 at 12:10 UTC, after the 21 December unlock.
- [x] The [API contract](README.md#api-contract) matches the required endpoints. The brief specifies no named AI tools.
- [x] Code and required documentation are published on the public main branch; the targeted credential/history audit passed.
- [x] Unauthenticated HTTPS/API and WSS access passed. Guest Chrome, mobile and an actual Chrome Incognito window loaded the live score without a hosting login; the private-window score advanced.
- [x] Hosted signup/login, fan rejection from admin simulation, replay, predictions and settlement, leaderboard, real moderated chat (201/422), provider commentary, grounded Ask, and persisted history across redeployment passed. Recaps rendered in the browser. Positive admin simulation remains verified locally rather than on the hosted service.
- [x] The final runtime passed an independent cloud 50-client check: maximum conservative latency bound 218 ms; maximum ball interval 2.694 s; reconnect catch-up 993 ms, no gaps, duplicates or reorders. [Timing and raw results](reports/ws-cloud.json), [successful workflow](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51924327166).
- [ ] Persistent hosting/database and provider access remain available through 31 January 2027.
- [x] A dedicated free UptimeRobot HTTP/S monitor checks `/api/matches` every five minutes. Its first result was Up on 26 December 2026. GitHub's actual scheduled runs were hours apart, so its workflow remains supplementary. Monitoring reduces idle sleep risk but cannot guarantee future availability.
- [x] The older exposed Groq key was revoked with owner approval; the active replacement key remains configured.
- [ ] The owner reviewed the implementation and can explain replay, grounding and 100,000-fan limits, and can truthfully confirm the submission declaration.

Confirm the final links in the assessment form before submitting. The supplied form listed 27 December 2026 at 23:59 IST and locks links after submission. See the [deployment instructions](README.md#containers-and-deployment) and [AI usage log](README.md#ai-usage-log).

The free Render service sleeps when idle, and free database/provider quotas are finite. UptimeRobot now checks the database-backed API every five minutes independently of a local computer; its monitor remains active until paused by the owner. The supplementary availability workflow checks health and persisted simulator progression on a five-minute schedule through 31 January 2027, 23:59 IST. Lossless archives and reduced SQL traffic lower capacity pressure. GitHub schedules can be delayed, and quotas are shared, so continuous simulation and AI availability through that date remain unguaranteed. Rotation of the database password shared in chat remains an owner action. Credentials are stored in Render secrets and are absent from tracked files. [Hosted smoke results](reports/hosted-smoke.json)

The final capacity-optimized runtime is `3b0fd108e55169c2fe6fabbba65906a01c954b74`. Its [Linux CI passed](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51923399244), and [final hosted auth, role, grounded Ask, real moderation and incognito checks passed](reports/hosted-final.json). This is functional evidence rather than a future uptime guarantee.

The first published release passed Linux install, unit tests, database checks, API/WebSocket integration tests, production build, and the submission audit. [GitHub CI for the earlier release](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51784360889)
