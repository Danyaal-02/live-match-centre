# Krikbuzz Live — Architecture & Specification

## 1. Overview & Goals
**Krikbuzz Live** is a mobile-first, real-time cricket match centre engineered to deliver sub-second ball updates, zero-loss reconnect replay, live over predictions, moderated fan chat, and grounded AI commentary/Q&A—built with enterprise production-grade reliability, security, and observability.

### Finalized Stack
- **Frontend (`apps/web`):** Next.js (App Router), TypeScript (`strict: true`), Tailwind CSS, TanStack Query (server state), SSR-safe `AuthContext` (session state), React Hook Form + Zod (forms & validation)
- **Backend (`apps/api`):** Node.js, Express, TypeScript (`strict: true`), native WebSockets (`ws`), `pino` + `pino-http` (structured HTTP logging), `prom-client` (Prometheus metrics), `@asteasolutions/zod-to-openapi` + `swagger-ui-express` (OpenAPI 3.0.3 docs)
- **Database:** MongoDB with Mongoose
- **Pub/Sub, Locking & Rate Limiting:** Redis (scales WS hub across 2+ API instances, single-leader simulator lock, and distributed sliding-window chat rate limit)
- **AI Layer:** Provider-agnostic wrapper (`gemini` primary → `groq` optional → deterministic fallback when no API key is configured, on timeout, or when circuit breaker is open)
- **Good-to-Have & Bonus Features Included:**
  - **G1:** Multi-instance WebSocket hub scaled across 2 instances (`api-1`, `api-2`) via Redis Pub/Sub — deployed in production as **Vercel (`apps/web`) → Cloudflare Worker LB (`live-match-centre.mddanyaal02.workers.dev`) → Render `api-1` & `api-2`** (with `X-Krikbuzz-Upstream` header and `502`/`503`/`504` failover)
  - **G2:** AI innings summary with 3 highlights on innings completion
  - **PWA Offline Scorecard & Wicket Push Alerts:** Service worker caching latest scoreboard & ball snapshot for offline reading, plus optional Web Push (`web-push` + VAPID, `urgency: "high"`) notifications for wickets
  - **Voice "Ask the match":** Browser-native Web Speech API (`SpeechRecognition`) feeding `/api/matches/:id/ask`

### System Diagram

```mermaid
flowchart LR
  User["Browser / Mobile PWA"] -->|HTTPS / WSS| Vercel["Vercel (apps/web)"]
  User -->|API & WS| CF["Cloudflare Worker LB<br/>(X-Krikbuzz-Upstream)"]
  CF -->|Failover 502/503/504| API1["Render api-1<br/>(INSTANCE_ID=api-1)"]
  CF -->|Failover 502/503/504| API2["Render api-2<br/>(INSTANCE_ID=api-2)"]
  API1 --> Mongo["MongoDB Atlas"]
  API2 --> Mongo
  API1 <--> Redis["Upstash Redis<br/>(match:*:events pub/sub,<br/>leader lock, rate limit)"]
  API2 <--> Redis
  API1 -.->|Async / Grounded| AI["AI Providers<br/>(Gemini → Groq → Fallback)"]
  API2 -.->|Async / Grounded| AI
```

---

## 2. Repository Structure (Modular Enterprise Layout)
```text
krikbuzz-live/
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── config/                # env.ts (Zod fail-fast), db.ts, redis.ts, logger.ts (pino), constants.ts, openapi.ts (zod-to-openapi)
│   │   │   ├── types/                 # Shared domain types, Express augmentations, WS wire contracts
│   │   │   ├── utils/                 # asyncHandler.ts, errors.ts (AppError), crypto.ts, cricketMath.ts, http.ts, time.ts
│   │   │   ├── models/                # Mongoose schemas & indexes (User, Match, Ball, Prediction, ChatMessage, PushSubscription)
│   │   │   │   └── index.ts
│   │   │   ├── repositories/          # Data-access layer (isolates Mongoose queries & aggregations)
│   │   │   │   ├── user.repo.ts
│   │   │   │   ├── match.repo.ts
│   │   │   │   ├── ball.repo.ts
│   │   │   │   ├── prediction.repo.ts
│   │   │   │   ├── chat.repo.ts
│   │   │   │   └── push.repo.ts
│   │   │   ├── schemas/               # Zod request/query/WS-handshake validation schemas
│   │   │   │   ├── auth.schema.ts
│   │   │   │   ├── match.schema.ts
│   │   │   │   ├── prediction.schema.ts
│   │   │   │   ├── chat.schema.ts
│   │   │   │   ├── ask.schema.ts
│   │   │   │   ├── simulate.schema.ts
│   │   │   │   ├── notification.schema.ts
│   │   │   │   └── ws.schema.ts
│   │   │   ├── middleware/            # Express middleware pipeline
│   │   │   │   ├── requestId.ts       # pino-http + correlationId / x-request-id propagation
│   │   │   │   ├── security.ts        # helmet, strict CORS allowlist, global IP rate limit
│   │   │   │   ├── auth.ts            # JWT verify (issuer/audience) + optionalAuth
│   │   │   │   ├── requireAdmin.ts    # RBAC role guard
│   │   │   │   ├── rateLimit.ts       # Distributed Redis sliding-window chat limiter
│   │   │   │   ├── validate.ts        # Generic Zod body/query/params validator
│   │   │   │   └── errorHandler.ts    # Sanitized error mapper (11000 → 409, Zod → 400, etc.)
│   │   │   ├── services/              # Pure business logic & orchestration
│   │   │   │   ├── auth.service.ts
│   │   │   │   ├── match.service.ts
│   │   │   │   ├── scoring.service.ts # Over-completion prediction scoring (10/3/0)
│   │   │   │   ├── prediction.service.ts
│   │   │   │   ├── chat.service.ts
│   │   │   │   ├── stats.service.ts   # MongoDB aggregation pipelines for Ask & summaries
│   │   │   │   ├── metrics.service.ts # WS counts, latency histograms (p50/p95/p99), counters + prom-client registry
│   │   │   │   ├── pubsub.service.ts  # Redis publish/subscribe + auto-resubscribe + state
│   │   │   │   ├── notification.service.ts # Optional VAPID Web Push wicket alerts (non-blocking)
│   │   │   │   ├── seed.service.ts    # Idempotent admin + "demo" match seeding
│   │   │   │   ├── simulator/
│   │   │   │   │   ├── lock.ts        # Redis single-leader lease (NX PX + Lua renew/release)
│   │   │   │   │   ├── delivery.ts    # Pure random delivery generator
│   │   │   │   │   ├── transition.ts  # Pure innings rollover & cycle_reset transition
│   │   │   │   │   ├── engine.ts      # BallEngine orchestration
│   │   │   │   │   ├── rosters.ts     # Demo teams, batters, bowlers
│   │   │   │   │   └── index.ts       # Start/stop/pause/next orchestration
│   │   │   │   └── ai/
│   │   │   │       ├── providers/
│   │   │   │       │   ├── gemini.provider.ts
│   │   │   │       │   ├── groq.provider.ts
│   │   │   │       │   └── fallback.provider.ts  # Deterministic templates & regex rules
│   │   │   │       ├── providerRunner.ts # Timeout + fallback chain runner
│   │   │   │       ├── commentary.ts  # Ball commentary & bounded CommentaryQueue
│   │   │   │       ├── moderation.ts  # Sync regex + LLM chat moderation
│   │   │   │       ├── ask.ts         # Grounded match Q&A handler
│   │   │   │       ├── summary.ts     # Innings summary & InningsSummaryService
│   │   │   │       ├── prompts.ts     # Commentary, moderation, Ask (grounding), summary prompts
│   │   │   │       ├── circuitBreaker.ts
│   │   │   │       ├── queue.ts       # Bounded async commentary queue
│   │   │   │       └── index.ts       # Thin public re-export facade
│   │   │   ├── controllers/           # Thin HTTP adapters (parse validated req → call service → res)
│   │   │   │   ├── health.controller.ts
│   │   │   │   ├── auth.controller.ts
│   │   │   │   ├── match.controller.ts
│   │   │   │   ├── prediction.controller.ts
│   │   │   │   ├── chat.controller.ts
│   │   │   │   ├── ask.controller.ts
│   │   │   │   ├── simulate.controller.ts
│   │   │   │   └── notification.controller.ts
│   │   │   ├── routes/                # Route registration & middleware wiring only
│   │   │   │   ├── health.routes.ts
│   │   │   │   ├── docs.routes.ts     # /api/docs + /api/docs.json (disabled in production)
│   │   │   │   ├── auth.routes.ts
│   │   │   │   ├── notification.routes.ts
│   │   │   │   ├── match.routes.ts
│   │   │   │   ├── prediction.routes.ts
│   │   │   │   ├── chat.routes.ts
│   │   │   │   ├── ask.routes.ts
│   │   │   │   ├── simulate.routes.ts
│   │   │   │   └── index.ts           # Mounts all /api/* routers
│   │   │   ├── ws/                    # Native WebSocket hub
│   │   │   │   ├── hub.ts             # Upgrade handler, room registry, fan-out broadcaster
│   │   │   │   ├── replay.ts          # Syncing state, bounded buffer, ?since & last-20 snapshot
│   │   │   │   ├── heartbeat.ts       # 30s ping/pong reaper
│   │   │   │   └── serializer.ts      # Flattens Redis envelopes to wire format
│   │   │   ├── app.ts                 # Express app factory (testable without listening)
│   │   │   ├── shutdown.ts            # Graceful SIGTERM/SIGINT handler
│   │   │   └── index.ts               # Server bootstrap only
│   │   ├── tests/                     # 46 API tests / 20 suites (verified 52/52 monorepo total)
│   │   │   ├── unit/                  # cricketMath, scoring, replay buffer, circuitBreaker, AI fallback, notifications
│   │   │   ├── integration/           # .gitkeep placeholder (no integration tests yet)
│   │   │   ├── contracts/             # Every REST endpoint + WS handshake/wire schema + OpenAPI/Prometheus
│   │   │   └── load/                  # 50-client cross-instance WS latency test
│   │   ├── Dockerfile                 # Multi-stage, non-root
│   │   └── package.json
│   └── web/
│       ├── public/                    # manifest.json, sw.js, icons/
│       ├── src/
│       │   ├── app/
│       │   │   ├── layout.tsx
│       │   │   ├── globals.css
│       │   │   ├── page.tsx           # Match centre list / landing
│       │   │   ├── login/page.tsx
│       │   │   └── matches/[id]/page.tsx
│       │   ├── components/
│       │   │   ├── providers/         # QueryProvider (TanStack Query client wrapper)
│       │   │   ├── ui/                # Reusable primitives (Button, Card, Badge, Skeleton, Toast, Tabs)
│       │   │   ├── layout/            # Header, ConnectionBadge, OfflineBanner, NavBar, ServiceWorkerRegistrar
│       │   │   ├── match/             # Scoreboard, AdminControls, WicketAlertsToggle, BallFeed, BallItem, InningsSummaryCard, CycleBanner, MatchCentreClient
│       │   │   ├── predictions/       # PredictionPanel, OverBucketPicker, Leaderboard
│       │   │   ├── chat/              # ChatPanel, ChatMessageItem, ChatInput
│       │   │   └── ask/               # AskMatchPanel, VoiceInputButton, QuickPrompts
│       │   ├── context/
│       │   │   └── AuthContext.tsx    # SSR-safe session context (localStorage hydrated on mount)
│       │   ├── hooks/
│       │   │   ├── useMatchSocket.ts  # Exponential backoff + jitter + since=<seq> replay + query cache sync
│       │   │   ├── useAuth.ts         # Thin delegate over AuthContext
│       │   │   └── useSpeechInput.ts  # Web Speech API wrapper + graceful fallback
│       │   ├── lib/
│       │   │   ├── api/               # Domain-split typed fetch clients
│       │   │   │   ├── client.ts      # Base fetch wrapper (auth header, error parsing)
│       │   │   │   ├── auth.api.ts
│       │   │   │   ├── matches.api.ts
│       │   │   │   ├── predictions.api.ts
│       │   │   │   ├── chat.api.ts
│       │   │   │   ├── ask.api.ts
│       │   │   │   └── notifications.api.ts
│       │   │   ├── env.ts             # Validated NEXT_PUBLIC_API_URL / NEXT_PUBLIC_WS_URL
│       │   │   ├── queryKeys.ts       # Centralized TanStack Query key factory
│       │   │   ├── schemas.ts         # Zod form schemas (login, signup, prediction, chat, ask)
│       │   │   ├── storage.ts         # Safe localStorage helpers (session, offline snapshot, lastSeq)
│       │   │   ├── wsReducer.ts       # Pure WS event reducer (unit-testable)
│       │   │   └── format.ts          # Overs, run rate, relative time formatters
│       │   └── types/                 # Frontend API & WS event contracts
│       ├── tests/                     # 6 web tests / 4 suites (verified 52/52 monorepo total)
│       │   ├── unit/                  # config, storage, API client, PWA assets, wsReducer
│       │   └── components/            # .gitkeep placeholder (no component tests yet)
│       ├── Dockerfile                 # Multi-stage, non-root
│       └── package.json
├── docker-compose.yml                 # mongodb, redis, api-1 (:4001), api-2 (:4002), web (:3000)
├── .env.example
├── ARCHITECTURE.md
└── README.md
```

---

## 3. Data Models (MongoDB / Mongoose)

### `User`
- `name`: `string` (required)
- `email`: `string` (required, unique, lowercase, trimmed)
- `passwordHash`: `string` (required, `bcryptjs`, `BCRYPT_ROUNDS` validated `10–12`, default `12`)
- `role`: `"fan" | "admin"` (default: `"fan"`)
- `createdAt`: `Date`
- **Seeding:** On startup, upsert one admin account from `ADMIN_EMAIL` / `ADMIN_PASSWORD` env vars so tests can authenticate as admin immediately.

### `Match`
- `matchId`: `string` (required, unique — always seed `"demo"`)
- `title`: `string`
- `teams`: `{ a: string, b: string }`
- `status`: `"live" | "innings_break" | "completed"`
- `currentCycleId`: `number` (default: `1`; increments when `demo` match loops)
- `lastSeq`: `number` (default: `0`; **globally monotonic per `matchId`** across cycles, incremented atomically with `findOneAndUpdate({ matchId }, { $inc: { lastSeq: 1 } }, { new: true })`)
- `innings`: `1 | 2`
- `battingTeam`: `string`
- `bowlingTeam`: `string`
- `target`: `number | null`
- `score`: `{ runs: number, wickets: number, legalBalls: number, oversDisplay: string, runRate: number }`
- `inningsSummaries`: `[{ cycleId: number, innings: 1 | 2, highlights: string[], createdAt: Date }]`

### `Ball`
- `matchId`: `string` (indexed)
- `cycleId`: `number` (indexed)
- `seq`: `number` (strictly increasing integer per `matchId`)
- **Unique Compound Index:** `{ matchId: 1, seq: 1 }`
- `innings`: `1 | 2`
- `over`: `number` (1-indexed: over `1` = `0.1` to `0.6`)
- `ballInOver`: `number | null` (`1..6` for legal balls, `null` for wides/no-balls)
- `batter`: `string`
- `bowler`: `string`
- `runsOffBat`: `number`
- `extras`: `{ type: "none" | "wide" | "noball" | "bye" | "legbye", runs: number }`
- `totalRuns`: `number`
- `isLegal`: `boolean` (`false` for `wide` and `noball`; `true` otherwise)
- `isWicket`: `boolean`
- `wicketType`: `string | null` (`"bowled" | "caught" | "lbw" | "run_out" | "stumped" | null`)
- `scoreSnapshot`: `{ runs: number, wickets: number, legalBalls: number, oversDisplay: string, runRate: number }`
- `commentary`: `string | null` (populated asynchronously after live WS broadcast)
- `timestamp`: `Date`

### `Prediction`
- `matchId`: `string`
- `cycleId`: `number` (stamped server-side from `match.currentCycleId`)
- `userId`: `ObjectId` (ref: `User`)
- `innings`: `1 | 2`
- `over`: `number` (1-indexed)
- `bucket`: `"0-5" | "6-10" | "11+"`
- `status`: `"pending" | "scored"` (default: `"pending"`)
- `points`: `0 | 3 | 10` (default: `0`)
- **Unique Compound Index:** `{ matchId: 1, cycleId: 1, userId: 1, innings: 1, over: 1 }`

### `ChatMessage`
- `matchId`: `string`
- `userId`: `ObjectId` (ref: `User`)
- `userName`: `string`
- `text`: `string`
- `createdAt`: `Date`
- **Index:** `{ matchId: 1, createdAt: -1 }`

### `PushSubscription`
- `endpoint`: `string` (required, unique, trimmed)
- `keys`: `{ p256dh: string, auth: string }` (required)
- `matchId`: `string` (required, indexed)
- `userId`: `ObjectId | null` (ref: `User`, default: `null`)
- `createdAt`: `Date` (default: `Date.now`)

---

## 4. Redis Pub/Sub (G1), Locking & Rate Limiting (M5)

### Pub/Sub Channels & Flat WS Payload
- **Internal Redis Channel:** `match:{matchId}:events`
- **Internal Redis Envelope:**
  ```json
  {
    "type": "ball | commentary | chat | innings_summary | leaderboard | cycle_reset",
    "matchId": "demo",
    "seq": 42,
    "payload": {}
  }
  ```
- **Client WS Broadcast (wire format):** Before calling `ws.send(...)`, the WS hub MUST flatten `"ball"` events so `"type"` and `"seq"` are **top-level keys** (not nested inside `payload`):
  ```json
  {
    "type": "ball",
    "seq": 42,
    "matchId": "demo",
    "cycleId": 1,
    "innings": 1,
    "over": 3,
    "ballInOver": 2,
    "batter": "Batter A",
    "bowler": "Bowler B",
    "runsOffBat": 4,
    "extras": { "type": "none", "runs": 0 },
    "totalRuns": 4,
    "isLegal": true,
    "isWicket": false,
    "wicketType": null,
    "scoreSnapshot": { "runs": 28, "wickets": 1, "legalBalls": 14, "oversDisplay": "2.2", "runRate": 12.0 },
    "commentary": null,
    "timestamp": "2026-12-25T03:00:00.000Z"
  }
  ```
- **Multi-Instance Flow:**
  1. Whichever API instance processes a ball, commentary update, chat message, or summary writes to MongoDB first.
  2. It publishes the event envelope to Redis (`match:{matchId}:events`).
  3. All API instances (`api-1`, `api-2`) subscribe to the channel and fan out the flattened event to their locally connected WebSocket clients subscribed to `matchId`.

### Single-Leader Simulator Lock & Cluster Pause
- Lock key: `lock:simulator:demo`
- Acquisition: `SET lock:simulator:demo <instanceId> NX PX 5000` (renewed/released via Lua scripts only if the stored value matches `<instanceId>`).
- Cluster pause key: `simulator:demo:paused` (set by admin `{ action: "stop" }` and cleared by `{ action: "start" }` so pausing on one instance prevents the standby instance from taking over).
- In production, the Cloudflare Worker load balancer attaches `X-Krikbuzz-Upstream` (`api-1` or `api-2`) to responses so reviewers can verify which Render instance handled each request in DevTools → Network.
- Ensures only one API instance advances the `demo` match when running `api-1` and `api-2` concurrently.

### Distributed Chat Rate Limit
- Key: `rl:chat:{matchId}:{userId}` (Redis Sorted Set `ZADD` with timestamp scores, `ZREMRANGEBYSCORE` outside 10s window).
- Limit: **5 messages per 10 seconds** per user per match across all API instances (Lua script executes before moderation, so `422`-blocked attempts also count toward the window).
- On limit exceeded: return HTTP `429 Too Many Requests` with a `Retry-After` response header.

---

## 5. Required API & WebSocket Contract

| Method / Path | Auth | Behavior / Response |
|---|---|---|
| `GET /api/health` | Public | `200 { "status": "ok" }` (contract liveness probe) |
| `GET /api/ready` | Public | Pings MongoDB, Redis & pub/sub subscription state; `200` if ready, `503` otherwise |
| `GET /api/metrics` | Public/Internal | Active WS connections per instance, fan-out latency (`p50`/`p95`/`p99`), moderation blocks, AI fallback count |
| `GET /api/metrics/prometheus` | Public/Internal | Prometheus text exposition format (`prom-client`: default Node.js metrics + `krikbuzz_*` WS, latency, moderation, AI fallback metrics) |
| `GET /api/docs` | Dev/Non-Prod | Interactive Swagger UI generated from Zod schemas (`404` when `NODE_ENV=production`) |
| `GET /api/docs.json` | Dev/Non-Prod | OpenAPI 3.0.3 JSON specification generated via `@asteasolutions/zod-to-openapi` (`404` when `NODE_ENV=production`) |
| `POST /api/auth/signup` | Public | Body `{ email, password, name }` → `201 { "token": "...", "user": { id, name, email, role: "fan" } }` |
| `POST /api/auth/login` | Public | Body `{ email, password }` → `200 { "token": "...", "user": { id, name, email, role } }` |
| `GET /api/matches` | Public | `200 { "matches": [...] }` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `200 { "balls": [...] }` (all balls with `seq > since`, sorted `seq ASC`) |
| `POST /api/matches/:id/predictions` | Bearer | Body `{ innings, over, bucket }` → `201 { "prediction": { id, matchId, cycleId, userId, innings, over, bucket, status, points } }`. Server stamps `cycleId = match.currentCycleId`. Rejects `409 Conflict` if any ball for `{ matchId, cycleId, innings, over }` already exists, if `innings < match.innings`, if `over` is active/completed, or on MongoDB duplicate-key error (`11000`). |
| `GET /api/matches/:id/leaderboard` | Public | `200 { "leaderboard": [{ userId, name, points, exactHits }] }`. Aggregates across **all cycles** for `matchId` by default (optional `?cycle=current`). Sorted by `points DESC`, `exactHits DESC`, `name ASC`. |
| `POST /api/matches/:id/chat` | Bearer | Body `{ text }` → `201 { "message": { id, matchId, userId, userName, text, createdAt } }`. `429` (with `Retry-After`) if rate-limited (`422`-blocked attempts also count toward the `5 / 10s` Lua window); `422` if moderation flags abuse (not saved/published). |
| `POST /api/matches/:id/ask` | Public/Bearer | Body `{ question }` → `200 { "answer": "..." }` grounded strictly in MongoDB stats. |
| `POST /api/matches/:id/simulate` | Admin only | Body `{ action: "next" \| "start" \| "stop" }`. `next` → `200 { action: "next", ball, match, inningsEnded, cycleReset }`; `start` → `200 { action: "start", running, paused: false, alreadyRunning }`; `stop` → `200 { action: "stop", running: false, paused: true }`. `start`/`stop` only support `matchId === "demo"` (`400` otherwise). `401` if unauthenticated, `403` if `role !== "admin"`. |
| `GET /api/notifications/vapid-public-key` | Public | `200 { "enabled": boolean, "publicKey": string \| null }` (gracefully disabled when VAPID env vars are unset) |
| `POST /api/notifications/subscribe` | Public/Bearer | Body `{ matchId, subscription: { endpoint, keys: { p256dh, auth } } }` → `201` (upsert by `endpoint`) |
| `DELETE /api/notifications/unsubscribe` | Public | Body `{ endpoint }` → `200 { "unsubscribed": true, "removed": boolean }` |

### WebSocket Endpoint
- URL: `ws://<host>/ws?matchId=<id>&since=<seq>`
- Every ball message MUST include top-level `"type": "ball"` and strictly increasing integer `"seq"`.
- **Zero-Loss Reconnect Replay Algorithm:**
  1. Validate handshake query (`matchId`, optional `since`) with Zod.
  2. Attach socket to match room in `syncing` state with a bounded per-socket `buffer[]`.
  3. **When `since` IS provided:**
     - If `since >= match.lastSeq`: send no historical balls; transition straight to live streaming.
     - Otherwise: query `Ball.find({ matchId, seq: { $gt: since } }).sort({ seq: 1 })`, send all replayed balls in order, and track `lastReplayedSeq`.
  4. **When `since` is omitted or empty:** Do NOT replay from `0`. Send `{ "type": "snapshot", "match": ... }` plus the **last 20 balls** of the current `cycleId` (sorted `seq ASC`), then transition to live streaming from `lastSeq`.
  5. Flush any buffered live events where `event.seq > lastReplayedSeq` (deduplicated by `seq`).
  6. Switch socket to `live` state for direct streaming.
- **Heartbeat, Close Codes & Reconnect:** Server runs a `30s` `ping/pong` heartbeat to reap dead sockets. Close codes: `1008` (invalid handshake query or unknown match), `1013` (per-socket sync buffer overflow), `1001` (graceful server shutdown). Client reconnects using exponential backoff + jitter and sends its last persisted `seq`.

---

## 6. Demo Match Simulator & Cricket Math
- Match ID: `demo` (always live, emits at least 1 ball every **3 seconds**, loops indefinitely).
- **Overs Calculation:** Legal balls only (`wide` and `noball` add runs but do NOT increment `legalBalls`).
  - `oversDisplay = "${Math.floor(legalBalls / 6)}.${legalBalls % 6}"`
  - `runRate = legalBalls === 0 ? 0 : Number(((runs / legalBalls) * 6).toFixed(2))`
- **Looping Strategy:** When a match finishes (all out / overs complete / target chased), increment `currentCycleId`, reset `score` to `0/0` (`0.0` overs), publish `cycle_reset`, and **keep `lastSeq` incrementing globally**.
- **Prediction Scoring:** Triggered automatically when an over completes (6th legal ball of that over):
  - Exact bucket match: **10 points**
  - Adjacent bucket (`0-5` ↔ `6-10` or `6-10` ↔ `11+`): **3 points**
  - Otherwise: **0 points**

---

## 7. AI Layer & Grounding Guardrails

Module `apps/api/src/services/ai/` (`index.ts` facade + `providerRunner.ts` + `commentary.ts` + `moderation.ts` + `ask.ts` + `summary.ts` + `providers/` + `prompts.ts` + `circuitBreaker.ts` + `queue.ts`):
- Reads `AI_PROVIDER` (`"gemini" | "groq" | "fallback"`, default `"fallback"`), `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `GROQ_API_KEY`, `GROQ_MODEL` (default `openai/gpt-oss-20b`).
- Optional Web Push wicket alerts (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) are dispatched asynchronously on wickets with `{ TTL: 60, urgency: "high" }`, deleting stale `404`/`410` subscriptions automatically.
- Hard timeouts: **`2.5s`** for chat moderation, **`5s`** for commentary/Q&A/innings summaries.
- Bounded async queue (`queue.ts`) for commentary generation so a slow LLM never piles up memory.
- Circuit breaker (`circuitBreaker.ts`) opens after consecutive failures and automatically routes to deterministic template/rule-based fallback (`providers/fallback.provider.ts`).

1. **Live Ball Commentary (Non-Blocking):**
   - Persist raw ball & broadcast `{ type: "ball", seq, ... }` immediately (<100ms).
   - Run async commentary generation using **only** the current ball's JSON payload.
   - Update `Ball.commentary` and broadcast `{ type: "commentary", seq, text }`.
2. **Chat Moderation (Synchronous):**
   - Fast profanity/abuse regex pre-filter → LLM binary classifier (`ALLOW` / `BLOCK`).
   - If blocked: return HTTP `422`, do NOT save to MongoDB, do NOT publish to Redis.
3. **"Ask the Match" (Zero-Hallucination):**
   - Compute authoritative stats via MongoDB aggregation pipeline on current `cycleId`: top batters (runs, balls), top bowlers (wickets, runs conceded, legal balls), phase breakdown, last 6 balls, fall of wickets.
   - Pass **only** that JSON context to the LLM with system prompt: answer strictly from the provided JSON; never invent numbers; if the data cannot answer the question, reply: *"I don't have enough data from the match record to answer that."*
4. **Innings Summary (G2):**
   - On innings completion, pass aggregated innings summary JSON to LLM → generate exactly 3 concise highlights → save to `Match.inningsSummaries` and publish `innings_summary`.

---

## 8. Enterprise Production Standards
- **Validation & Security:** Zod validation on all HTTP bodies, query params, WS handshakes, and env vars (fail fast on boot). Enable `helmet`, strict CORS allowlist, global IP rate limiting, `bcryptjs` hashing (`BCRYPT_ROUNDS` `10–12`, default `12`), short-lived JWTs with `issuer`/`audience` verification, and sanitized production error responses (no stack traces).
- **Observability:** `pino` + `pino-http` structured JSON logging with `requestId` / `correlationId` propagated across HTTP handlers and simulator ticks (health/ready probes logged at `debug`). Metrics exposed in both JSON (`/api/metrics`) and Prometheus text format (`/api/metrics/prometheus`). OpenAPI 3.0.3 docs generated from Zod schemas (`/api/docs`, `/api/docs.json`, disabled in production).
- **Graceful Shutdown:** Handle `SIGTERM`/`SIGINT` by stopping simulator ticks, closing the WS server with code `1001`, draining HTTP connections, and closing Redis/MongoDB clients cleanly.
- **Packaging & Quality Gates:** TypeScript `strict: true`, ESLint/Prettier config, non-root multi-stage Dockerfiles, healthchecks in `docker-compose.yml`, automated unit tests, contract tests, and a 50-client cross-instance WS latency test.
- **Production Topology & Local Dev:** Production runs **Vercel (`apps/web`) → Cloudflare Worker LB (`live-match-centre.mddanyaal02.workers.dev`) → Render `api-1` & `api-2`** sharing MongoDB Atlas + Upstash Redis (automatic `502`/`503`/`504` failover and `X-Krikbuzz-Upstream` header; reference Worker script in `infra/cloudflare-worker/worker.js`). For local multi-instance development, `docker-compose.yml` launches MongoDB, Redis, `api-1`, `api-2`, and `web` (or run two API terminals on `PORT=4001`/`4002` against local/cloud MongoDB + Redis).

### Architecture Trade-offs
- **Redis Pub/Sub vs. Kafka/NATS:** Chosen for low operational complexity and sub-50ms fan-out on Upstash Redis; messages are ephemeral (at-most-once), so durability and zero-loss reconnect rely on MongoDB (`Ball` collection + `?since=<seq>` replay) rather than broker retention.
- **Single-Leader Simulator Lock (`lock:simulator:demo`):** Prevents duplicate balls across `api-1` and `api-2` with minimal coordination (`SET NX PX` + Lua renew/release); a leader crash incurs up to one lock TTL (`5s`) before standby failover.
- **Render Free-Tier Cold Starts:** Keeps hosting zero-cost, at the trade-off of ~30–60s spin-up delay after ~15 minutes of inactivity (mitigated by the Cloudflare Worker failing over to a warm peer on `502`/`503`/`504`).
- **`422`-Blocked Chat Messages Count Toward `5 / 10s` Limit:** Running the Redis Lua rate limiter *before* AI moderation protects LLM quota and API latency from abusive spam bursts, though legitimate users retrying after a blocked message consume a window slot.
- **Synchronous Chat Moderation Latency:** Adds up to `2.5s` worst-case latency before `201` (bounded by timeout + regex pre-filter + circuit breaker), trading a small send delay for guaranteeing abusive content is never persisted or broadcast.
- **Per-Instance WS Fan-Out:** Simple and fast for hundreds of concurrent fans; at 100k+ fans, horizontal API pods, Redis Cluster/sharded pub/sub, cached snapshots/leaderboards, and jittered reconnects would be required.

---

## 9. Build Milestones (Complete)

All Milestones 1–6 and bonus features are implemented and verified (`52/52` automated tests: `46` API / `20` suites, `6` web / `4` suites; 50-client cross-instance WS load test):

- [x] **Milestone 1 — Infra & Core API:** `docker-compose.yml`, Zod env validation, `pino` + `pino-http` logger, Mongoose models & indexes, admin + `demo` match seeding, JWT auth & RBAC middleware, `helmet`/CORS/error handler, `/api/health`, `/api/ready`, `/api/metrics`, `/api/metrics/prometheus`, `/api/docs`.
- [x] **Milestone 2 — Ball Engine, Simulator & Redis WS Hub (G1):** Atomic `seq` generator, legal-ball cricket math, Redis single-leader lease + cluster pause (`simulator:demo:paused`), Redis pub/sub fan-out, flat WS ball payloads, reconnect replay with buffering + default last-20-balls handling, 30s heartbeat, admin `/simulate`.
- [x] **Milestone 3 — Predictions, Leaderboard & Chat:** Server-side `cycleId` stamping, over-locking (`409`), duplicate-key mapping (`409`), automatic end-of-over scoring (`10`/`3`/`0`), all-cycles leaderboard aggregation (+ `?cycle=current`), Redis sliding-window rate limit (`5 / 10s` → `429` + `Retry-After`), sync AI moderation (`422`).
- [x] **Milestone 4 — AI Commentary, Q&A & Innings Summary (G2):** Provider-agnostic AI wrapper (`gemini` → `groq` → fallback + hard timeouts + circuit breaker), bounded async commentary queue, MongoDB-aggregated "Ask the match" with strict grounding prompt, G2 innings summaries (3 highlights).
- [x] **Milestone 5 — Next.js Mobile-First Web Client + Bonus:** Live scoreboard, ball-by-ball feed, predictions panel, leaderboard, chat, Ask the match (with Web Speech API voice input), PWA manifest + service worker for offline scorecard, Web Push wicket alerts (`Wicket Alerts` toggle, optional VAPID), TanStack Query + `AuthContext` + React Hook Form/Zod, exponential backoff WS reconnect using `since=<seq>`, accessibility basics.
- [x] **Milestone 6 — Verification & Tests:** Contract tests for REST/WS/OpenAPI/Prometheus, unit tests for cricket math/scoring/replay/AI/notifications, graceful `SIGTERM`/`SIGINT` shutdown check, and 50-client cross-instance WS latency test (`<1s` delivery across `api-1` and `api-2`).