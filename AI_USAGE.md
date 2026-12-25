# AI usage log

## Development assistance disclosure

OpenAI's Codex coding assistant was used in the project conversation to help plan, implement, debug, document, and test this application. The work was AI-assisted; it should not be described as unaided development. The exact underlying assistant model/version and a complete prompt transcript were not recorded in the repository.

| Stage | Assistance requested and resulting work | Validation |
| --- | --- | --- |
| Initial build | Shared implementation plan; React/TypeScript client; Express API; PostgreSQL migrations; auth, scoring, predictions and replay. | Unit, isolated database and API/WebSocket integration checks. |
| Reliability | Replay races, offline recovery, persistence, idempotent awards, AI outage handling. | Forced ordering tests, browser convergence and container restart checks. |
| AI integration | Configurable OpenAI/Groq/custom adapter, server-side keys, grounded Ask, moderated chat, commentary workers and budgets. | Deterministic transport tests plus eight real Groq requests with zero live fallbacks in the recorded isolated run. |
| Extensions | Three-highlight innings recaps; Redis pub/sub, durable outbox, shared quotas and worker election. | Summary tests; two-process and two-container Redis/failover records. |
| Product review | Lavender theme, responsive layouts, scorecard details, contrast, navigation and ball outcome colors. | Chrome screenshots, keyboard/contrast checks and scoring/replay tests. |
| Submission preparation | Architecture/data-model diagrams, requirement mapping, reviewer instructions, secret-history audit and release checklist. | Repository checks and the evidence linked below. |

The project owner supplied requirements, chose the direction, supplied server-side provider credentials, and requested revisions. The owner must review the code, understand the architecture and trade-offs, and make their own truthful authorship/understanding declaration. This log does not certify that personal review has occurred.

## Runtime model use

The selected provider is configurable. Recorded real-provider checks used Groq `openai/gpt-oss-20b`. No model training or fine-tuning is performed. Requests go from server modules to the provider; secrets are excluded from source control and frontend output.

| Task / code entry | Input sent | Accepted model output | Guardrail and fallback |
| --- | --- | --- | --- |
| `AiService.commentary` / `commentary` | Batter name, credited runs, extras and wicket for one committed ball. | `style`: `plain` or `lively`. | Server renders all factual wording. Style cached by outcome. Bounded asynchronous worker persists a line for every ball; factual fallback on failure/budget exhaustion. |
| `AiService.ask` / `ask` | User question. | Supported `intent` and `scope` enums. | Queries server-owned match data at a captured sequence. Templates render numbers, names, ties and scope. Common-question fallback; refuse unsupported data or clarify ambiguity. |
| `AiService.moderate` / `moderation` | Submitted chat text. | Boolean `allow`. | Deny with 422; invalid/unavailable result fails closed with 503. Store/publish only after approval. |
| `AiService.arrangeHighlights` / `summary` | Three server-computed factual highlights. | Each of `score`, `batter`, `over` exactly once in the ordering. | Cannot change facts. Deterministic order if validation or provider fails. |

These are internal methods and task labels, not externally exposed function-calling tools. The original supplied Krikbuzz brief mandates endpoint names and does not specify any AI tool names. The public API contract is listed in [REQUIREMENTS.md](REQUIREMENTS.md).

## Evidence and limitations

- [Real-provider verification](reports/hosted-ai.json): eight hosted requests, zero live fallbacks; additional deliberate outage checks exercised two fallback paths. These tests used normal HTTP routes, PostgreSQL and WebSockets in an isolated database.
- [Normal preview verification](reports/live-runtime.json): respectful chat, blocked threat and grounded Ask against the local running app.
- [General verification](reports/verification.md): tests, browser and scaling evidence with their scope and limitations.
- Integration tests inject explicit local test doubles. They are separate from the real-provider verification and normal runtime adapter.
- The free-tier provider and app budgets can temporarily limit chat/Ask. A configured key alone does not guarantee quota. No unattended availability or public latency claim is made before hosted verification.
- User chat text/questions and selected cricket facts are sent to the configured provider. Public demo users should not submit sensitive personal information.

Provider secrets, raw credentials and private conversation content are not included in this log. Revoking the older key exposed in the conversation remains an owner/provider-console action until independently confirmed.
