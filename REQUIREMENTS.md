# Requirement and submission audit

Source: the complete Krikbuzz Live Full Stack Developer brief and submission-form screenshot supplied by the project owner on 25 December 2026. This document maps that brief to the actual implementation. Local evidence and public deployment evidence are distinguished.

## Required contract

| Method and exact path | Body/query and response | Auth |
| --- | --- | --- |
| `GET /api/health` | Exactly `{"status":"ok"}`. | Public |
| `POST /api/auth/signup` | `{email,password,name}` → `{token,user}`. | Public |
| `POST /api/auth/login` | `{email,password}` → `{token,user}`. | Public |
| `GET /api/matches` | Match list including `demo`, score, targets and sequence. | Public |
| `GET /api/matches/:id/balls?since=<seq>` | `{balls:[...]}`; every ball after the validated cursor, ordered. | Public |
| `WebSocket /ws?matchId=<id>&since=<seq>` | Replay followed by live JSON messages; deliveries have `type:"ball"` and increasing integer `seq`. | Public |
| `POST /api/matches/:id/predictions` | `{innings,over,bucket}`; bucket `0-5`, `6-10` or `11+`. | Bearer fan/admin |
| `GET /api/matches/:id/leaderboard` | Persisted points, ranks and version. | Public |
| `POST /api/matches/:id/chat` | `{text}`; approved chat, or blocked content HTTP 422. | Bearer fan/admin |
| `POST /api/matches/:id/ask` | `{question}` → `{answer:"..."}`. | Public |
| `POST /api/matches/:id/simulate` | Records one additional simulated delivery. | Bearer admin only |

Additional routes are `/api/me`, `/api/capabilities`, `/api/time` for uncached latency calibration, saved predictions, chat history, and innings summaries. Required paths, JSON field names and bucket values remain unchanged. No function-calling tool names are specified in the original brief; the generic submission checklist's tool-name condition introduces no additional named tool here.

## Mandatory and optional features

| ID | Implementation and local evidence | Public release status |
| --- | --- | --- |
| M1 Auth/roles | Argon2id, JWT Bearer auth, signup/login, server-loaded role; isolated auth/expiry/admin checks. | Needs live signup/login and role smoke check. |
| M2 Live feed | Every delivery durable and sequenced; legal-ball overs, totals, strike and run rate; scripted extras/wickets/chase/rollover tests. | Needs deployed simulator ticking indefinitely. |
| M3 Realtime | 50 local clients, twelve deliveries each, ordered replay and reconnect; no gaps/duplicates/reorders. | Hosted 50-client delivery under one second remains unverified. Same-host latency is not hosted evidence. |
| M4 Predictions | First-delivery lock including extras, one pick/user/over, idempotent scoring, live standings, partial-over voids; transaction races and browser award checks. | Needs public reviewer walkthrough. |
| M5 Chat | Realtime persisted chat, five attempts/ten seconds/user, real AI allow/block verified, blocked chat 422; moderation outage 503. | Needs public hosted chat and current provider quota check. |
| M6 AI | Async line for every ball; model-selected cached styles and factual fallback; grounded Ask uses stored data, scope, ties and refusals. Real Groq verification recorded. | Needs deployed provider check. Fresh model calls are not made for every ball; caching/fallback are disclosed. |
| M7 Product | Responsive UI, loading/empty/error states, keyboard tabs, labels, reduced motion and contrast; Chrome walkthrough and screenshots. | Needs live incognito check. |
| G1 Redis | Two processes and containers, outbox, pub/sub, shared quotas, recovery and failover verified. | Optional; default release can run one instance. |
| G2 Summary | Three persisted factual highlights per innings, tied leaders/overs, model ordering and fallback. | Implemented; verify recaps on the public URL. |
| Bonus | Offline scorecard PWA, voice Ask and wicket push are not implemented. Network reconnect recovery is implemented and is not claimed as a PWA. | Deferred; no bonus claim. |

See [reports/verification.md](reports/verification.md) for measured results. Previous container and Redis records predate the latest scorecard UI patch; the release image must be built from the final commit.

## Submission form gates

| Gate | Record |
| --- | --- |
| Public GitHub repo created after 21 Dec, 00:00 IST | GitHub API confirms `https://github.com/SRISANJAYG/Krikbuzz` is public and was created at 2026-12-25 12:10:22 UTC, after the required unlock. The release is pushed to main and GitHub CI passes. See reports/submission-audit.json and reports/github-release.json. |
| No secrets in current files/history | A local scan of 138 historical blobs found no configured credentials or provider-key patterns before this documentation patch. Repeat the versioned audit before pushing. This is a targeted scan, not proof against every possible secret format. |
| Working public URL in incognito | Pending hosting and deployed browser verification. |
| Remains up through 31 Jan | Require independent, persistent hosting and database through 31 January 2027. Future availability requires owner billing/account continuity and monitoring. |
| README setup / `.env.example` / test logins / status / AI log | Documented in [README.md](README.md), [.env.example](.env.example), and [AI_USAGE.md](AI_USAGE.md). Reviewer signup provides a separate fan login without a shared password. |
| Architecture diagram, data model, trade-offs | [ARCHITECTURE.md](ARCHITECTURE.md). |
| Exact endpoints and named tools | All required routes above match the supplied brief and integration coverage. No named AI tools appear in that brief. |
| Three-line description, maximum 600 characters | Prepared in [SUBMISSION.md](SUBMISSION.md). |
| Personal authorship/understanding declaration | Owner must personally review and truthfully confirm. AI assistance is disclosed. The assistant cannot certify this declaration for the owner. |

The form closes Sunday 27 December at 23:59 IST according to the supplied screenshot, and submitted links lock. Confirm the form's current deadline directly before submitting. Do not submit placeholder URLs or declare public checks complete while they are pending.
