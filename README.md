# Krikbuzz Live

A mobile-first, real-time cricket match centre engineered for sub-second ball updates, zero-loss WebSocket reconnect replay, live over predictions, moderated fan chat, and grounded AI commentary/Q&A.

> **Status:** Milestone 1 (Infra & Core API) complete. See [`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full specification, schemas, edge cases, and build milestones.

---

## Tech Stack

- **Frontend (`apps/web`):** Next.js (App Router), TypeScript (`strict: true`), Tailwind CSS *(Milestone 5)*
- **Backend (`apps/api`):** Node.js, Express, TypeScript (`strict: true`), native WebSockets (`ws`)
- **Database:** MongoDB with Mongoose
- **Pub/Sub, Locking & Rate Limiting:** Redis (`ioredis`)
- **AI Layer:** Provider-agnostic wrapper (`gemini` → `groq` → deterministic fallback) *(Milestone 4)*
- **Observability & Validation:** `pino` structured logging, Zod fail-fast env/request validation, `helmet`, strict CORS

---

## Repository Structure

```text
krikbuzz-live/
├── apps/
│   ├── api/                 # Express API, Mongoose models, auth/RBAC, health & metrics
│   └── web/                 # Next.js mobile-first client (Milestone 5)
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

- **API Instance 1:** `http://localhost:4001`
- **API Instance 2:** `http://localhost:4002`

### 3. Run Locally (Without Docker)
Ensure MongoDB and Redis are running (locally or via cloud URIs in `.env`), then:

```bash
npm install
npm run build
npm run start --workspace=apps/api
```

---

## Current API Endpoints (Milestone 1)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/health` | Public | Liveness probe → `{ "status": "ok" }` |
| `GET` | `/api/ready` | Public | Readiness probe (pings MongoDB & Redis; `503` if down) |
| `GET` | `/api/metrics` | Public | Instance metrics (WS connections, latency, moderation, AI fallbacks) |
| `POST` | `/api/auth/signup` | Public | Register a new `fan` account → `201 { token, user }` |
| `POST` | `/api/auth/login` | Public | Authenticate user → `200 { token, user }` |

*(Match feed, WebSocket `/ws`, predictions, leaderboard, chat, `/ask`, and admin `/simulate` land in Milestones 2–4.)*

---

## Scripts

Run from the repository root:

```bash
npm run typecheck      # Strict TypeScript check across workspaces
npm run build          # Compile workspaces
npm run lint           # ESLint (0 warnings)
npm run format:check   # Prettier check
npm test               # Run unit & contract tests
```

---

## Build Milestones

- [ ] **Milestone 1** — Infra & Core API (Docker, MongoDB/Redis, models, auth/RBAC, health/ready/metrics)
- [ ] **Milestone 2** — Ball Engine, Simulator & Redis WS Hub (G1)
- [ ] **Milestone 3** — Predictions, Leaderboard & Moderated Chat
- [ ] **Milestone 4** — AI Commentary, "Ask the Match" & Innings Summary (G2)
- [ ] **Milestone 5** — Next.js Mobile-First Web Client + Bonus (PWA offline scorecard, Voice Q&A)
- [ ] **Milestone 6** — Contract Tests, Load Test (50+ WS clients) & Verification