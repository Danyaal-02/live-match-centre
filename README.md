# Krikbuzz Live

A mobile-first, real-time cricket match centre delivering sub-second ball updates, zero-loss WebSocket reconnect replay, live over predictions, moderated fan chat, grounded AI commentary/Q&A, offline PWA scorecards, and Web Push wicket alerts.

See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full specification, data models, and wire formats.

---

## Live Links

| Service | URL |
|---|---|
| **Frontend (Vercel)** | https://live-match-centre.vercel.app |
| **Live Match Centre** | https://live-match-centre.vercel.app/matches/demo |
| **Load-Balanced API (Cloudflare Worker)** | `https://live-match-centre.mddanyaal02.workers.dev` |
| **Load-Balanced WebSocket** | `wss://live-match-centre.mddanyaal02.workers.dev/ws` |
| **Health Probe (via LB)** | https://live-match-centre.mddanyaal02.workers.dev/api/health |
| **Readiness Probe (via LB)** | https://live-match-centre.mddanyaal02.workers.dev/api/ready |
| **Backend Instance `api-1` (Render)** | `https://live-match-centre.onrender.com` |
| **Backend Instance `api-2` (Render)** | `https://live-match-centre-api-2.onrender.com` |

> **Note:** Render's free tier spins down after ~15 minutes of inactivity — expect a ~30–60s cold start on the first request after idle.

---

## Screenshots

### Live Scoreboard & Match Centre

| Live Matches (`/`) | Scoreboard, Innings Summary & Admin Controls (`/matches/demo`) |
|---|---|
| ![Krikbuzz Live home page showing the live IND vs AUS demo match card](./docs/screenshots/home-live-matches.jpg) | ![Live scoreboard showing score, target, Innings 1 AI summary, Wicket Alerts toggle, Admin controls, Ask the Match, and Predict the Over](./docs/screenshots/live-scoreboard-admin.jpg) |

*Left: Match landing page with live status badge. Right: Real-time scoreboard with 3-highlight innings summary, Web Push toggle, admin controls, grounded AI Q&A, and over prediction panel.*

### Ball-by-Ball Feed, Leaderboard & Fan Chat

![Ball-by-ball feed with wicket and no-ball commentary, over prediction panel, cycle leaderboard, and moderated fan chat](./docs/screenshots/ball-feed-leaderboard-chat.jpg)

*Live feed with async commentary (`W` wicket, `5nb` no-ball), `Lock Prediction`, `All Cycles` / `Current Cycle` leaderboard, and moderated fan chat.*

### Authentication (`/login`)

| Sign In | Create Fan Account |
|---|---|
| ![Sign In tab on the Krikbuzz Live login page](./docs/screenshots/auth-sign-in.jpg) | ![Create Account tab on the Krikbuzz Live login page](./docs/screenshots/auth-create-account.jpg) |

*React Hook Form + Zod validated login and fan registration views.*

### Installed PWA App

![Krikbuzz Live installed as a standalone desktop PWA showing the live match centre, Innings 2 AI summary, recent balls, Ask the Match, and ball-by-ball feed](./docs/screenshots/pwa-desktop-app.jpg)

*Standalone installable PWA window with offline scorecard caching and Web Push wicket alerts support.*

---

## Demo Admin Login

Use the seeded admin account on `/login` to test admin controls:

| Field | Value |
|---|---|
| **Email** | `admin@krikbuzz.local` |
| **Password** | `An00n9GPR3U_-f7X` |

**What admin access unlocks:**
- Shows the amber **`ADMIN`** badge in the header and unlocks the **Admin** controls bar inside the live scoreboard (`POST /api/matches/:id/simulate`, which returns `401` when unauthenticated and `403` for `fan` accounts):
  - **Pause Auto** — pauses automatic simulator ticks cluster-wide via Redis (`simulator:demo:paused`).
  - **Next Ball** — advances the live match by one delivery immediately.
  - **Resume Auto** — clears the pause flag and resumes the 3-second ball simulator loop.

Fans can sign up for a regular `fan` account at `/login` to submit over predictions, chat, and compete on the leaderboard.

---

## Key Features

- **Live Scoreboard & Ball-by-Ball Feed:** Always-live `demo` match (~3s delivery ticks, infinite `cycleId` looping), atomic monotonic `seq` numbers, legal-ball overs/run-rate math, and recent-ball strip.
- **Zero-Loss WS Reconnect Replay:** Clients reconnect with `since=<lastSeq>` using exponential backoff + jitter; the server buffers live events during DB replay and flushes without duplicates or gaps.
- **Multi-Instance Redis Pub/Sub Hub:** Scales WebSocket fan-out across 2+ API instances with a single-leader Redis simulator lock (`lock:simulator:demo`) and 30s ping/pong heartbeat.
- **Predictions & Cycle Leaderboard:** Predict next over's runs bucket (`0-5`, `6-10`, `11+`); `409` guards on locked/duplicate overs, automatic end-of-over scoring (`10` exact / `3` adjacent / `0` miss), live WS leaderboard updates, and `All Cycles` / `Current Cycle` toggles.
- **Moderated Fan Chat:** Cross-instance chat with synchronous regex + LLM moderation (`422`, never saved or broadcast) and distributed Redis sliding-window rate limiting (`5` messages / `10s` → `429`).
- **Grounded AI Commentary, Ask the Match & Voice Input:** Non-blocking queued per-ball commentary, MongoDB-aggregated Q&A with strict grounding & exact refusal string, and browser-native Web Speech API `Mic` button with graceful fallback.
- **AI Innings Summary (G2):** Generates 3 concise highlights on innings completion and persists/broadcasts them to the scoreboard.
- **Offline PWA Scorecard:** Service worker (`public/sw.js`, bypassing `/_next/` HMR chunks) caches the latest scorecard snapshot and shows an offline banner when disconnected.
- **Wicket Alerts (Web Push):** Optional VAPID-backed browser push notifications dispatched asynchronously on wickets with automatic `404`/`410` stale subscription cleanup.

---

## Feature Status

| Area | Feature | Status |
|---|---|---|
| **Core** | Auth & RBAC (`fan` signup/login, seeded `admin`, JWT issuer/audience) | ✅ Implemented |
| **Core** | Live `demo` ball simulator (~3s cadence, infinite `cycleId` loop, legal-ball overs & RR) | ✅ Implemented |
| **Core** | Native WebSocket hub (flat ball payloads, `?since=<seq>` replay, last-20 snapshot, 30s heartbeat) | ✅ Implemented |
| **Core** | Over predictions (`0-5`/`6-10`/`11+`, `409` locked/dup, `10`/`3`/`0` auto-scoring) & cycle leaderboard | ✅ Implemented |
| **Core** | Moderated fan chat (sync regex + LLM `422`, distributed Redis `5/10s` → `429` + `Retry-After`) | ✅ Implemented |
| **Core** | Non-blocking AI ball commentary (bounded queue, circuit breaker, deterministic fallback) | ✅ Implemented |
| **Core** | Grounded **Ask the Match** AI Q&A (MongoDB aggregations, exact refusal string) | ✅ Implemented |
| **Core** | Mobile-first responsive UI (`390x844`, `44px` tabs, a11y landmarks, RHF+Zod, TanStack Query) | ✅ Implemented |
| **G1** | Multi-instance WS scaling (Vercel → Cloudflare Worker LB → Render `api-1`/`api-2` + Redis pub/sub) | ✅ Implemented |
| **G2** | AI innings summary (3 highlights persisted & broadcast on innings completion) | ✅ Implemented |
| **Bonus** | Offline PWA scorecard (installable manifest, `sw.js`, offline banner & cached snapshot) | ✅ Implemented |
| **Bonus** | Voice **Ask the Match** (Web Speech API `Mic` button with graceful fallback) | ✅ Implemented |
| **Bonus** | Wicket Alerts Web Push (optional VAPID keys, `urgency: "high"`, stale `404`/`410` cleanup) | ✅ Implemented |
| **Quality** | Observability & docs (`pino-http`, Prometheus `/api/metrics/prometheus`, OpenAPI `/api/docs`, `52/52` tests, 50-client WS load test) | ✅ Implemented |

---

## AI Usage Log

### Development-Time AI Assistance
- **How AI was used:** Assisted with milestone scaffolding, modular refactoring (`apps/api` layered architecture, pure `reduceMatchWsEvent` reducer, `services/ai/*` split), contract/unit test authoring, and documentation drafts.
- **Manually verified & reviewed:** Live dual-instance (`api-1`/`api-2`) testing against MongoDB Atlas and Upstash Redis, 50-client cross-instance WebSocket latency load test (`500/500`, `0` ordering/flat failures, `p99 < 200ms`), interactive desktop + mobile (`390x844`) Playwright QA, strict `typecheck`/`lint`/`build` gates, `52/52` automated tests, `.env.example` parity & secret scans, and real fixes caught during verification (e.g., `"top scorer"` fallback regex, Zod version deduplication for `tsc`, `next dev` SW registration & HMR bypass, cluster-wide simulator pause, and `redisPubSub` readiness check).

### In-App AI Architecture & Grounding
- **Provider chain:** `gemini` (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`) → `groq` (`GROQ_MODEL`, default `openai/gpt-oss-20b`) → deterministic rule/template fallback (`AI_PROVIDER=fallback` works with zero external API keys).
- **Resilience:** Hard timeouts (`2.5s` moderation, `5s` commentary/Q&A/summaries), shared circuit breaker (`AI_CIRCUIT_BREAKER_THRESHOLD` / `COOLDOWN_MS`), and bounded async commentary queue (`AI_COMMENTARY_QUEUE_MAX`) so slow/rate-limited LLM APIs never block live ball delivery.
- **Hallucination control:** **Ask the Match** passes only MongoDB-aggregated JSON stats for the active `cycleId` and instructs the model to reply with `"I don't have enough data from the match record to answer that."` whenever data is missing.

---

## Project Overview & Architecture

```text
live-match-centre/
├── apps/
│   ├── api/                 # @krikbuzz/api — Express, ws hub, Mongoose, Redis, AI, Web Push, metrics & OpenAPI
│   └── web/                 # @krikbuzz/web — Next.js 15 App Router, TanStack Query, RHF+Zod, PWA
├── docker-compose.yml       # Local multi-instance stack (mongodb, redis, api-1, api-2, web)
├── .env.example             # Placeholder environment template
├── ARCHITECTURE.md          # Detailed spec & module layout
└── package.json             # npm workspaces root
```

### Production Scaling & Load Balancing (G1)

```text
Vercel (apps/web)
        │  HTTPS / WSS
        ▼
Cloudflare Worker Load Balancer (live-match-centre.mddanyaal02.workers.dev)
   ├──► Render api-1 (INSTANCE_ID=api-1) ──┐
   └──► Render api-2 (INSTANCE_ID=api-2) ──┴──► MongoDB Atlas + Upstash Redis (match:*:events pub/sub & leader lock)
```

- **Load Balancing & Failover:** All HTTP and WebSocket traffic hits the Cloudflare Worker (`live-match-centre.mddanyaal02.workers.dev`), which distributes requests across `api-1` and `api-2` with automatic failover on HTTP gateway errors (`502` / `503` / `504`).
- **Upstream Verification Header:** Responses include `X-Krikbuzz-Upstream` (`api-1` or `api-2`) so reviewers can verify load balancing directly in DevTools → Network.
- **Shared State & Cross-Instance Fan-Out:** Both Render instances connect to the same **MongoDB Atlas** database and **Upstash Redis** instance. Redis pub/sub (`match:*:events`) fans out ball, commentary, chat, leaderboard, and innings summary events to WebSocket clients connected on either instance, while the distributed leader lock ensures only one instance drives the `demo` ball simulator.
- **Cold Starts:** Render's free tier spins down after ~15 minutes of inactivity, so the first request after an idle period may take ~30–60s.

### Tech Stack
- **Frontend (`@krikbuzz/web`):** Next.js 15 (App Router, standalone output), TypeScript (`strict`), Tailwind CSS, TanStack Query v5, SSR-safe `AuthContext`, React Hook Form + Zod, PWA Service Worker & Web Speech API.
- **Backend (`@krikbuzz/api`):** Node.js (`>=20`), Express, TypeScript (`strict`), native WebSockets (`ws`), `pino` + `pino-http`, `prom-client` (`/api/metrics/prometheus`), `@asteasolutions/zod-to-openapi` + `swagger-ui-express` (`/api/docs`, disabled in production), `helmet`, strict CORS, `express-rate-limit`.
- **Database & Messaging:** MongoDB Atlas (`mongoose`), Upstash Redis (`ioredis`) for pub/sub fan-out, simulator locking, and distributed rate limiting.
- **AI & Push:** Provider-agnostic AI wrapper (`gemini` → `groq` → deterministic fallback) with hard timeouts, circuit breaker, and bounded queue; `web-push` with optional VAPID keys.

---

## Step-by-Step Local Setup

### 1. Prerequisites
- **Node.js** `>= 20` and **npm**
- **MongoDB** (local MongoDB 7 or MongoDB Atlas URI)
- **Redis** (local Redis 7 or Upstash Redis URL)

### 2. Clone & Install
```bash
git clone https://github.com/Danyaal-02/live-match-centre.git
cd live-match-centre
npm ci
```

### 3. Environment Variables Checklist
Copy `.env.example` to `.env` and fill in your own values (placeholders only — never commit `.env` or real keys/URIs):

```bash
cp .env.example .env
```

- **Core API (required):**
  - `PORT` (default `4001`), `INSTANCE_ID` (default `api-1`), `NODE_ENV` (`development`)
  - `MONGODB_URI` — e.g. `mongodb://127.0.0.1:27017/krikbuzz_live`
  - `REDIS_URL` — e.g. `redis://127.0.0.1:6379`
  - `CORS_ORIGINS` — comma-separated allowlist, e.g. `http://localhost:3000,http://127.0.0.1:3000`
  - `JWT_SECRET` — random string, at least 32 characters
  - `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` — seeded admin account
- **Optional AI providers** (defaults to `AI_PROVIDER=fallback`, no API keys required):
  - `AI_PROVIDER` (`fallback` | `gemini` | `groq`), `GEMINI_API_KEY`, `GROQ_API_KEY`, `GEMINI_MODEL`, `GROQ_MODEL`
- **Optional Web Push wicket alerts** (hidden/disabled cleanly when unset):
  - `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:admin@krikbuzz.local`)
  - Generate keys with `npx web-push generate-vapid-keys`
- **Web App (`@krikbuzz/web`):**
  - `NEXT_PUBLIC_API_URL=http://localhost:4001`
  - `NEXT_PUBLIC_WS_URL=ws://localhost:4001/ws`

> See [`.env.example`](./.env.example) and [`apps/api/src/config/env.ts`](./apps/api/src/config/env.ts) for optional tuning variables (`LOG_LEVEL`, `JWT_*`, `BCRYPT_ROUNDS`, `GLOBAL_RATE_LIMIT_*`, `SIMULATOR_*`, `WS_*`, `CHAT_RATE_LIMIT_*`, `AI_*`).

### 4. Start the API
```bash
# Terminal 1 — API instance 1 (:4001)
npm run dev --workspace=@krikbuzz/api

# Terminal 2 (optional) — API instance 2 (:4002) for multi-instance fan-out
PORT=4002 INSTANCE_ID=api-2 npm run dev --workspace=@krikbuzz/api
```
*(PowerShell: `$env:PORT="4002"; $env:INSTANCE_ID="api-2"; npm.cmd run dev --workspace=@krikbuzz/api`.)*

### 5. Start the Web App
```bash
# Terminal 3 — Next.js dev server (:3000)
npm run dev --workspace=@krikbuzz/web
```

### 6. Verify Local URLs
- **Live Match Centre:** `http://localhost:3000/matches/demo`
- **Health Probe:** `http://localhost:4001/api/health`
- **Readiness Probe:** `http://localhost:4001/api/ready`
- **API Docs (Swagger UI, non-prod only):** `http://localhost:4001/api/docs`
- **Metrics (JSON / Prometheus):** `http://localhost:4001/api/metrics` and `http://localhost:4001/api/metrics/prometheus`

*(Alternatively, run `docker compose up --build` to launch MongoDB, Redis, `api-1`, `api-2`, and `web` together.)*

---

## API & WebSocket Summary

For full request/response shapes, error codes, and WS replay semantics, see **[API & WebSocket Contract](./ARCHITECTURE.md#5-required-api--websocket-contract)**.

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/health`, `/api/ready` | Public | Liveness (`ok`) & readiness (MongoDB, Redis, pub/sub) |
| `GET` | `/api/metrics`, `/api/metrics/prometheus` | Public | JSON snapshot & Prometheus text format (`krikbuzz_*`) |
| `GET` | `/api/docs`, `/api/docs.json` | Non-Prod | Swagger UI & OpenAPI 3.0.3 spec (`404` in production) |
| `POST` | `/api/auth/signup`, `/api/auth/login` | Public | Register (`fan`) & authenticate (`JWT`) |
| `GET` | `/api/matches`, `/api/matches/:id/balls?since=<seq>` | Public | List matches & replay ordered balls (`seq > since`) |
| `POST` | `/api/matches/:id/predictions` | Bearer | Over prediction (`0-5`/`6-10`/`11+`; `409` locked/dup) |
| `GET` | `/api/matches/:id/leaderboard` | Public | All-cycles leaderboard (`?cycle=current` optional) |
| `POST` | `/api/matches/:id/chat` | Bearer | Moderated chat (`422` abuse, `429` over `5/10s`) |
| `POST` | `/api/matches/:id/ask` | Public/Bearer | Grounded match Q&A from MongoDB stats |
| `POST` | `/api/matches/:id/simulate` | Admin | `{ action: "next" \| "start" \| "stop" }` |
| `GET/POST/DELETE` | `/api/notifications/*` | Public/Bearer | `vapid-public-key`, `subscribe`, `unsubscribe` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Flat live stream with replay buffering & 30s heartbeat |

---

## Deployment Notes

- **Backend on Render (`api-1` & `api-2`, `@krikbuzz/api`):**
  - Deploy two identical services (`api-1` at `https://live-match-centre.onrender.com`, `api-2` at `https://live-match-centre-api-2.onrender.com`).
  - **Build Command:** `npm ci --include=dev && npm run build --workspace=@krikbuzz/api`
  - **Start Command:** `npm run start --workspace=@krikbuzz/api` (runs `node dist/index.js`)
  - Both services share identical env vars **except** `INSTANCE_ID` (`INSTANCE_ID=api-1` and `INSTANCE_ID=api-2`): `NODE_ENV=production`, `MONGODB_URI` (MongoDB Atlas), `REDIS_URL` (Upstash Redis `rediss://...`), `JWT_SECRET` (32+ chars), `ADMIN_*`, `CORS_ORIGINS=https://live-match-centre.vercel.app,https://live-match-centre.mddanyaal02.workers.dev`, and optional `AI_*` / `VAPID_*` env vars.
  - Set health check path to `/api/health` (use `/api/ready` for full MongoDB/Redis/pub-sub checks). `/api/docs` and `/api/docs.json` return `404` automatically in production.
- **Load Balancer (Cloudflare Worker):**
  - Routes HTTP and WebSocket traffic across `api-1` and `api-2`, fails over on `502`/`503`/`504`, and attaches `X-Krikbuzz-Upstream: api-1 | api-2` to responses (reference script: [`infra/cloudflare-worker/worker.js`](./infra/cloudflare-worker/worker.js)).
- **Frontend on Vercel (`apps/web`):**
  - Set **Root Directory** to `apps/web`.
  - Point env vars at the Cloudflare Worker load balancer (baked at **build time** — redeploy after changing):
    - `NEXT_PUBLIC_API_URL=https://live-match-centre.mddanyaal02.workers.dev`
    - `NEXT_PUBLIC_WS_URL=wss://live-match-centre.mddanyaal02.workers.dev/ws`
  - Ensure `CORS_ORIGINS` on both Render services explicitly includes both the Vercel and Cloudflare Worker origins (wildcards `*` are rejected at boot).

---

## Scripts

```bash
npm run typecheck                               # Strict TypeScript check across workspaces
npm run lint                                    # ESLint (0 warnings)
npm run format:check                            # Prettier check
npm run build                                   # Build @krikbuzz/api + @krikbuzz/web
npm run build --workspace=@krikbuzz/api         # Build API only
npm run build --workspace=@krikbuzz/web         # Build standalone Next.js web app only
npm test                                        # Unit & contract tests across workspaces
npm run test:ws-load --workspace=@krikbuzz/api  # 50-client cross-instance WS load test (:4001 + :4002)
```
