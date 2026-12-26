# Krikbuzz Live

A mobile-first, real-time cricket match centre engineered for sub-second ball updates, zero-loss WebSocket reconnect replay, live over predictions, moderated fan chat, and grounded AI commentary/Q&A.

> **Status:** All Milestones 1–6 (`apps/api` + `apps/web`) are complete and verified. See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full specification, schemas, edge cases, and build milestones.

---

## Tech Stack

- **Frontend (`apps/web`):** Next.js (App Router, standalone output), TypeScript (`strict: true`), Tailwind CSS, TanStack Query v5, SSR-safe `AuthContext`, React Hook Form + Zod, PWA offline cache & Web Speech API voice input
- **Backend (`apps/api`):** Node.js, Express, TypeScript (`strict: true`), native WebSockets (`ws`)
- **Database:** MongoDB with Mongoose
- **Pub/Sub, Locking & Rate Limiting:** Redis (`ioredis`)
- **AI Layer:** Provider-agnostic wrapper (`gemini` → `groq` → deterministic fallback)
- **Observability, Docs & Security:** `pino` + `pino-http` structured logging, `prom-client` Prometheus metrics, `@asteasolutions/zod-to-openapi` + `swagger-ui-express`, Zod fail-fast env/request validation, `helmet`, strict CORS, `express-rate-limit`

---

## Repository Structure

```text
krikbuzz-live/
├── apps/
│   ├── api/                 # Express API, Mongoose models, auth/RBAC, WS hub, AI layer, metrics & OpenAPI
│   └── web/                 # Next.js mobile-first PWA client (standalone output)
├── docker-compose.yml       # MongoDB, Redis, api-1 (:4001), api-2 (:4002)
├── ARCHITECTURE.md          # Single source of truth (schemas, contracts, milestones)
├── .env.example             # Environment variable template
└── package.json             # npm workspaces root
```

---

## Getting Started

### 1. Environment Variables
Copy `.env.example` to `.env` and fill in your local values:

```bash
cp .env.example .env
```

> Replace default local-dev secrets (`JWT_SECRET`, `ADMIN_PASSWORD`, etc.) before deploying to any non-local environment.

### 2. Run with Docker Compose (Recommended)
Starts MongoDB, Redis, `api-1` (`:4001`), and `api-2` (`:4002`) with healthchecks:

```bash
docker compose up --build
```

- **API Instance 1:** `http://localhost:4001` (Swagger UI: `http://localhost:4001/api/docs`)
- **API Instance 2:** `http://localhost:4002`
- **Web Client:** `http://localhost:3000`

### 3. Run Locally (Without Docker)
Ensure MongoDB and Redis are running (locally or via cloud URIs in `.env`), then:

```bash
npm install
npm run build
npm run start --workspace=apps/api
```

---

### Enabling Live AI Providers (Optional)
By default, `AI_PROVIDER=fallback` uses deterministic templates and grounded MongoDB stats with zero external API keys. To enable live LLM calls (`gemini` → `groq` → deterministic fallback):

```env
# Primary Gemini (optional Groq backup)
AI_PROVIDER=gemini
GEMINI_API_KEY=your-gemini-api-key
GROQ_API_KEY=your-optional-groq-api-key

# Or Groq only
# AI_PROVIDER=groq
# GROQ_API_KEY=your-groq-api-key
```

### Enabling Wicket Push Notifications (Optional)
Generate a VAPID key pair and add it to `.env`. When unset, push alerts stay gracefully disabled and the **Wicket Alerts** toggle stays hidden:

```bash
npx web-push generate-vapid-keys
```

```env
VAPID_PUBLIC_KEY=your-vapid-public-key
VAPID_PRIVATE_KEY=your-vapid-private-key
VAPID_SUBJECT=mailto:admin@krikbuzz.local
```

When a wicket falls, `BallEngine` dispatches a non-blocking Web Push alert to match subscribers and automatically deletes stale `404`/`410` subscriptions. Clicking the notification focuses or opens `/matches/:id`.

---

## API, Observability & Docs Endpoints

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Liveness probe → `{ "status": "ok" }` |
| `GET` | `/api/ready` | Public | Readiness probe (pings MongoDB, Redis & pub/sub state; `503` if down) |
| `GET` | `/api/metrics` | Public | JSON instance metrics (WS connections, latency, moderation, AI fallbacks) |
| `GET` | `/api/metrics/prometheus` | Public | Prometheus text format (`krikbuzz_*` default + custom metrics) |
| `GET` | `/api/docs` | Non-Prod | Interactive Swagger UI generated from Zod schemas (`404` in production) |
| `GET` | `/api/docs.json` | Non-Prod | OpenAPI 3.0.3 JSON spec (`404` in production) |
| `POST` | `/api/auth/signup` | Public | Register a new `fan` account → `201 { token, user }` |
| `POST` | `/api/auth/login` | Public | Authenticate user → `200 { token, user }` |
| `GET` | `/api/matches` | Public | List seeded/active matches |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Replay balls with `seq > since` (`seq ASC`) |
| `POST` | `/api/matches/:id/predictions` | Bearer | Submit over prediction (`409` if locked/duplicate) |
| `GET` | `/api/matches/:id/leaderboard` | Public | Aggregated leaderboard across all cycles (or `?cycle=current`) |
| `POST` | `/api/matches/:id/chat` | Bearer | Moderated fan chat (`429` over 5/10s, `422` if blocked) |
| `POST` | `/api/matches/:id/ask` | Public/Bearer | Grounded match Q&A backed by MongoDB aggregations |
| `POST` | `/api/matches/:id/simulate` | Admin | Trigger next ball or cluster-wide `start`/`stop` |
| `GET` | `/api/notifications/vapid-public-key` | Public | VAPID enabled status and public key for Web Push |
| `POST` | `/api/notifications/subscribe` | Public/Bearer | Subscribe browser push endpoint for wicket alerts |
| `DELETE` | `/api/notifications/unsubscribe` | Public | Unsubscribe browser push endpoint |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Flat live stream with replay buffering & 30s heartbeat |

---

## Scripts

Run from the repository root:

```bash
npm run typecheck                           # Strict TypeScript check across workspaces
npm run build                               # Compile API + standalone Next.js web client
npm run lint                                # ESLint (0 warnings)
npm run format:check                        # Prettier check
npm test                                    # Run unit & contract tests across workspaces
npm run test:ws-load --workspace=@krikbuzz/api  # 50-client cross-instance WS latency test (api-1 :4001, api-2 :4002)
```

---

## Build Milestones

- [x] **Milestone 1** — Infra & Core API (Docker, MongoDB/Redis, models, auth/RBAC, health/ready/metrics)
- [x] **Milestone 2** — Ball Engine, Simulator & Redis WS Hub (G1)
- [x] **Milestone 3** — Predictions, Leaderboard & Moderated Chat
- [x] **Milestone 4** — AI Commentary, "Ask the Match" & Innings Summary (G2)
- [x] **Milestone 5** — Next.js Mobile-First Web Client + Bonus (PWA offline scorecard, Voice Q&A)
- [x] **Milestone 6** — Contract Tests, Load Test (50+ WS clients) & Verification