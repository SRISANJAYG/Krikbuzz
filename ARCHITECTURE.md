# Krikbuzz Live architecture

Krikbuzz Live simulates a continuous sequence of four-over, two-innings cricket exhibitions. PostgreSQL is authoritative. The browser renders committed snapshots and recovers missed deliveries using a contiguous sequence cursor. The implementation supports a single Node process and an optional two-instance Redis profile.

## Components

```mermaid
flowchart LR
  Fan[React mobile-first client] -->|REST and Bearer auth| API[Express API]
  Fan <-->|WebSocket replay and live events| Hub[WebSocket hub]
  API --> DB[(PostgreSQL)]
  Sim[Simulator elected by advisory lock] --> Engine[Serialized scoring transaction]
  Engine --> DB
  Engine -->|After commit, single instance| Hub
  Workers[Commentary and summary workers] --> DB
  Workers --> AI[Validated provider adapter]
  API -->|Moderation and Ask classification| AI
  AI --> LLM[Groq / OpenAI / custom compatible API]
  DB --> Outbox[Transactional outbox relay]
  Outbox --> Redis[(Optional Redis pub/sub and quotas)]
  Redis --> Hub
```

The production Docker image serves the Vite build, API, and WebSocket endpoint from one Express HTTP server. TLS terminates at the hosting proxy. The simulator targets a 2.6-second interval, allowing headroom under the three-second contract while reducing free-tier traffic. It creates the next fixture after the previous two innings complete and resumes durable state on restart.

## Data model

```mermaid
erDiagram
  MATCHES ||--o{ INNINGS : contains
  INNINGS ||--o{ DELIVERIES : records
  INNINGS ||--o{ PREDICTION_TARGETS : offers
  PREDICTION_TARGETS ||--o{ PREDICTIONS : receives
  USERS ||--o{ PREDICTIONS : makes
  PREDICTIONS ||--o| PREDICTION_RESULTS : settles
  MATCHES ||--o{ CHAT : contains
  USERS ||--o{ CHAT : writes
  MATCHES ||--o{ EVENT_OUTBOX : publishes
  MATCHES ||--o{ DELIVERY_ARCHIVES : retains
```

| Table | Key and responsibility |
| --- | --- |
| `users` | UUID; unique normalized email; Argon2id hash; server-controlled fan/admin role. |
| `matches` | Match ID, fixed teams/rosters, fixture, current innings and latest sequence. |
| `innings` | Composite `(match_id,id)`; fixture, batting team, state, batters, strike, totals, result and persisted recap. |
| `deliveries` | Composite `(match_id,seq)`; innings/over, batter runs, extras, legality, wicket, score snapshot and commentary. |
| `delivery_archives` | Composite `(match_id,fixture)`; losslessly compressed completed delivery rows, sequence range, row count and SHA-256 integrity digest. |
| `prediction_targets` | Composite `(match_id,innings,over_number)`; open/locked/settled/void. |
| `predictions` | UUID; unique match/innings/over/user; chosen bucket. |
| `prediction_results` | One row per prediction; terminal status and points, preventing double awards. |
| `chat` | Identity ID; match/user, approved text and timestamp. |
| `event_outbox` | Identity ID; committed event and publication status for Redis delivery. |

Foreign keys connect deliveries and targets to innings and predictions to their target/user. Replay uses the delivery primary key; an innings/over index supports scoring. Recent chat and pending commentary, summaries, and outbox rows have indexes. SQL migrations are transactional, ordered, and serialized by an advisory lock. See `migrations/`.

With `ARCHIVE_OLD_FIXTURES=true`, a leader-only worker atomically moves completed fixtures older than the latest three into Brotli archives after commentary and summaries finish. It validates a compression round trip before replacing live rows. Replay reads live and archived rows in one repeatable-read snapshot, checks archive integrity, orders by sequence and applies the original cutoff/limit. Every delivery, score and commentary remains recoverable; this is storage compaction rather than retention expiry. Current scoring and grounded Ask use the unarchived fixtures. Scoring SQL uses prepared statements on session-pooled connections, reuses transaction-local state and updates only the batter who faced the delivery to limit database traffic.

The scoring process also retains the last committed batting/history frame. It may reuse that frame only when its sequence and innings equal the values just read under the database match lock. A second writer, a restart or an innings change forces a database reload. Frames are replaced only after commit, so failed transactions cannot advance cached facts. Static roster metadata refreshes every minute. External Ask and replay continue to read persisted data.

## Scoring, predictions and publication

`recordDelivery` serializes work per match. Its database transaction locks the match row, locks the current prediction target, applies the delivery, updates strike and innings state, increments the sequence, inserts the delivery, settles or voids predictions, and saves the resulting snapshot. In Redis mode it also inserts the event into the outbox. Only committed state is published.

Wides and no-balls do not advance overs. Batter runs exclude extras. The simulator supports legal deliveries, wides, no-balls, and striker wickets; it is an exhibition engine rather than a complete cricket rules engine. Each innings ends at 24 legal balls, ten wickets, or a successful chase. Completed innings retain their final snapshot until the next delivery starts the next innings. Sequence and innings IDs increase across fixture boundaries.

Prediction submission takes the same match lock as scoring. A wide or no-ball locks the over just as a legal first delivery does. The unique user/over constraint enforces one pick. A correct bucket earns 10, an adjacent bucket 3, and the remaining bucket 0. An innings ending in an unfinished over voids that over's picks with zero points.

The engine opens the next fixture's first-over target during the preceding fixture's first innings, so even a one-ball chase leaves a voting window. Future innings retain their allocated IDs when they become active. The scoring transaction still locks each target on its first delivery. Migration 004 prepares upcoming targets for existing databases without changing the current fixture or delivery cursor.

The scorecard derives boundaries, partnerships and bowling from deliveries at the snapshot's sequence. The last five fielders rotate one over each. Old deliveries did not store a bowler; historical assignment is inferred with that same simulation rule. This choice is documented rather than presented as external cricket data.

## Replay and recovery

The socket subscribes before reading the database cutoff. It buffers live arrivals while replaying ordered batches after `since`, discards duplicates up to the cutoff, then flushes newer events before normal streaming. Gaps, excessive buffering, or backpressure close the connection so the client can recover.

The browser stores its score, bounded feed tail, and contiguous cursor together. It advances only for the next delivery sequence. Commentary merges by sequence without advancing the cursor. Chat merges by persisted message ID; leaderboard updates carry a version; recaps merge by innings. Reconnect fetches durable ancillary data. A five-second database watermark reveals a committed ball whose post-commit socket publication was missed. Ping/pong detects stale connections.

## Authentication and AI boundaries

Passwords use Argon2id. Expiring HS256 JWTs include an issuer; authenticated requests reload the database user and role. Signup always creates fans. Admin provisioning is a separate script. Inputs and bodies are bounded; SQL uses parameters. Auth and Ask quotas are per IP, and chat permits five attempts per rolling ten seconds per user, reserving a slot before moderation.

Provider keys live in server environment variables. The provider adapter enforces a deadline, concurrency cap, safe errors, JSON validation and configurable budgets. Groq uses its own key and fixed endpoint. Client code receives no provider secret.

The asynchronous commentary worker sends a batch of isolated delivery facts to the model, which writes a short line for each sequence. A strict cricket grammar checks every name, count, outcome and optional score against its own delivery. The worker commits each line and its source before publication. Invalid mappings, ungrounded lines, provider failures, quota exhaustion and stale queued work use factual fallback. Batching reduces request volume at the cost of waiting up to one batch interval for normal commentary.

Ask captures a fixture, innings and sequence watermark before model classification. Only supported intents/scopes survive schema validation. Server queries compute facts at that bound, including tied leaders and runs credited to the bat, then render the answer. Unsupported or ambiguous requests are refused or clarified. Common questions retain deterministic classification during outages. The model cannot provide arbitrary SQL or supply score values.

Moderation must return a validated allow/deny decision. Denial returns 422. Provider failure or invalid output returns 503, and no chat is stored or broadcast. Summaries have three server-computed highlights. The model can only order their keys. See the [AI usage log](README.md#ai-usage-log).

## Scaling and trade-offs

| Choice | Benefit | Cost or limit |
| --- | --- | --- |
| PostgreSQL and one match lock | Atomic score, picks, sequence and settlement | One match's writes serialize; transaction time must stay below delivery cadence. |
| Saved score snapshot per delivery | Exact recovery and reproducible grounded facts | History and replay responses grow continuously. |
| Same-origin Express deployment | One public URL and ordinary WebSocket upgrades | Needs an always-running process; a static-only host is insufficient. |
| Advisory-lock worker election | One simulator and worker owner with takeover | Needs dedicated database connections and careful shutdown. |
| Optional Redis and outbox | Two hubs share events and quotas; committed events survive interruptions | Additional service and eventual publication; clients deduplicate retried envelopes. |
| Bounded AI and factual templates | Scores remain correct during outages and quota limits | Commentary variety and interactive AI capacity depend on provider availability. |
| Contiguous browser cursor | Deterministic recovery after offline reload | Local storage can be unavailable; server recovery remains necessary. |

At 100,000 connections, socket memory, proxy limits, outbound bandwidth and reconnect bursts need capacity testing. Full-history REST replay would amplify database and response load. A larger deployment needs measured fan-out capacity, bounded/paginated recovery alongside the required contract, an archival policy, shared quotas, and sufficient provider capacity. No 100,000-fan claim is made.

## Verification and release

Unit and isolated integration tests cover scoring, prediction races, forced replay races, AI failures, roles and persistence. Chrome checks cover mobile layouts, keyboard access, contrast and offline recovery. The same-host 50-client test uses a shared monotonic clock; those timings are not remote-hosting measurements. Redis interruption and elected-process failover have separate recorded checks.

See the [local verification record](reports/verification.md), [API contract](README.md#api-contract), and [deployment instructions](README.md#containers-and-deployment). Public HTTPS/WSS, hosted fan-out latency, and reviewer access must be verified after deployment. The submission requires availability through 31 January 2027.
