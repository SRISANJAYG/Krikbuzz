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
- [x] Unauthenticated HTTPS/API and WSS access passed. The hosted simulator's measured maximum interval was 2.085 seconds. Guest Chrome and mobile views passed; an actual incognito-window walkthrough remains an owner check.
- [x] Hosted signup/login, fan rejection from admin simulation, replay, predictions and settlement, leaderboard, real moderated chat (201/422), provider commentary, grounded Ask, and persisted history across redeployment passed. Recaps rendered in the browser. Positive admin simulation remains verified locally rather than on the hosted service.
- [x] The hosted 50-client check passed: maximum conservative latency bound 228 ms; reconnect catch-up 909 ms, no gaps, duplicates or reorders. [Timing and raw results](reports/ws-hosted.json).
- [ ] Persistent hosting/database and provider access remain available through 31 January 2027.
- [ ] The owner has revoked the older exposed provider key.
- [ ] The owner reviewed the implementation and can explain replay, grounding and 100,000-fan limits, and can truthfully confirm the submission declaration.

Confirm the final links in the assessment form before submitting. The supplied form listed 27 December 2026 at 23:59 IST and locks links after submission. See the [deployment instructions](README.md#containers-and-deployment) and [AI usage log](README.md#ai-usage-log).

The free Render service sleeps when idle, and free database/provider quotas are finite. Continuous simulation and AI availability through 31 January are not guaranteed. The older exposed provider key's revocation and rotation of the database password shared in chat remain owner actions. Credentials are stored in Render secrets and are absent from tracked files. [Hosted smoke results](reports/hosted-smoke.json)

The first published release passed Linux install, unit tests, database checks, API/WebSocket integration tests, production build, and the submission audit. [GitHub CI for the earlier release](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51784360889)
