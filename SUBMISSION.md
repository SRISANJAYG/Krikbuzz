# Submission packet

## Form values

GitHub repository [SRISANJAYG/Krikbuzz](https://github.com/SRISANJAYG/Krikbuzz)

The live solution URL is pending public deployment and verification.

Three-line project description (under 600 characters)

```text
Krikbuzz Live is a mobile-first cricket match centre with live scores, replay, predictions, rankings and AI-moderated chat.
Built with React, TypeScript, Express, PostgreSQL and WebSockets, with Groq-powered grounded Ask and commentary, plus optional Redis scaling.
Next I would measure large-scale fan-out and add an offline scorecard, wicket notifications and voice Ask.
```

## Final checklist

- [x] GitHub repository was confirmed public and created on 25 December 2026 at 12:10 UTC, after the 21 December unlock.
- [x] The [API contract](README.md#api-contract) matches the required endpoints. The brief specifies no named AI tools.
- [ ] Publish the final reviewed code and confirm the public branch has README, ARCHITECTURE.md, .env.example, the AI usage log in README, and verification evidence. Run `npm run check:submission` before publishing.
- [ ] Public HTTPS/WSS URL works in incognito without a hosting login. The simulator keeps ticking at least once every three seconds.
- [ ] Deployed signup/login, fan/admin enforcement, replay, predictions, leaderboard, chat moderation, commentary, Ask, and recaps pass. Verify database persistence after an app restart.
- [ ] The hosted 50-client check verifies delivery within one second and ordered reconnect replay. Record its timing method and results.
- [ ] Persistent hosting/database and provider access remain available through 31 January 2027.
- [ ] The owner has revoked the older exposed provider key.
- [ ] The owner reviewed the implementation and can explain replay, grounding and 100,000-fan limits, and can truthfully confirm the submission declaration.

Confirm the final links in the assessment form before submitting. The supplied form listed 27 December 2026 at 23:59 IST and locks links after submission. See the [deployment instructions](README.md#containers-and-deployment) and [AI usage log](README.md#ai-usage-log).

The first published release passed Linux install, unit tests, database checks, API/WebSocket integration tests, production build, and the submission audit. [GitHub CI for the earlier release](https://github.com/SRISANJAYG/Krikbuzz/actions/runs/51784360889)
