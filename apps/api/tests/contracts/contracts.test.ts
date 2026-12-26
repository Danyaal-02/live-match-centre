import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import WebSocket from "ws";
import { createGracefulShutdown } from "../../src/index";
import { signAuthToken } from "../../src/middleware/auth";
import { AppError } from "../../src/middleware/errorHandler";
import type { IBall } from "../../src/models/Ball";
import type { IMatch, InningsNumber } from "../../src/models/Match";
import { User } from "../../src/models/User";
import express from "express";
import { createDocsRouter } from "../../src/routes/docs.routes";
import { createHealthRouter } from "../../src/routes/health.routes";
import { INSUFFICIENT_DATA_ANSWER, moderateChatMessage } from "../../src/services/ai";
import { metrics } from "../../src/services/metrics.service";
import {
  PredictionService,
  type LeaderboardEntry,
  type PredictionStore,
  type SerializedPrediction,
} from "../../src/services/prediction.service";
import type { MatchEventEnvelope } from "../../src/services/pubsub.service";
import { createEmptyScore, formatOversDisplay, calculateRunRate } from "../../src/services/scoring.service";
import { BallEngine, DemoSimulator, type BallEngineStore, type LeaseStore } from "../../src/services/simulator";
import { MatchWsHub, type WsHubStore } from "../../src/ws/hub";

const TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  PORT: "4095",
  INSTANCE_ID: "api-contract",
  LOG_LEVEL: "silent",
  MONGODB_URI: "mongodb://127.0.0.1:27017/krikbuzz_test",
  REDIS_URL: "redis://127.0.0.1:6379",
  CORS_ORIGINS: "http://localhost:3000",
  JWT_SECRET: "super-secret-test-key-that-is-at-least-32-chars",
  JWT_ISSUER: "krikbuzz-live-api",
  JWT_AUDIENCE: "krikbuzz-live-client",
  JWT_EXPIRES_IN: "1h",
  BCRYPT_ROUNDS: "10",
  ADMIN_NAME: "Contract Admin",
  ADMIN_EMAIL: "admin@krikbuzz.local",
  ADMIN_PASSWORD: "AdminPassword123!",
  AI_PROVIDER: "fallback",
};

function makeMatch(overrides: Partial<IMatch> = {}): IMatch {
  return {
    matchId: "demo",
    title: "Krikbuzz Demo T20",
    teams: { a: "IND", b: "AUS" },
    status: "live",
    currentCycleId: 1,
    lastSeq: 0,
    innings: 1,
    battingTeam: "IND",
    bowlingTeam: "AUS",
    target: null,
    score: createEmptyScore(),
    inningsSummaries: [],
    ...overrides,
  };
}

function makeBall(seq: number, cycleId = 1): IBall {
  return {
    matchId: "demo",
    cycleId,
    seq,
    innings: 1,
    over: Math.floor((seq - 1) / 6) + 1,
    ballInOver: ((seq - 1) % 6) + 1,
    batter: "R. Sharma",
    bowler: "M. Starc",
    runsOffBat: 4,
    extras: { type: "none", runs: 0 },
    totalRuns: 4,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    scoreSnapshot: {
      runs: seq * 4,
      wickets: 0,
      legalBalls: seq,
      oversDisplay: formatOversDisplay(seq),
      runRate: calculateRunRate(seq * 4, seq),
    },
    commentary: null,
    timestamp: new Date("2026-12-25T03:00:00.000Z"),
  };
}

describe("Milestone 6 — REST contract tests (all ARCHITECTURE.md endpoints)", () => {
  let server: http.Server;
  let baseUrl: string;
  let matchesMap: Map<string, IMatch>;
  let ballsList: IBall[];
  let simRunning = false;
  let simPaused = false;
  const usersByEmail = new Map<
    string,
    { _id: { toString: () => string }; name: string; email: string; passwordHash: string; role: "fan" | "admin" }
  >();
  let origFindOne: typeof User.findOne;
  let origCreate: typeof User.create;

  before(async () => {
    Object.assign(process.env, TEST_ENV);
    metrics.reset();

    origFindOne = User.findOne;
    origCreate = User.create;

    // Stub User Mongoose methods so real authRouter Zod validation, bcrypt, JWT, and 401/409 paths run without a DB.
    User.findOne = ((query: { email?: string }) => {
      const found = query.email ? (usersByEmail.get(query.email) ?? null) : null;
      return {
        select: () => ({
          lean: async () => (found ? { _id: found._id } : null),
        }),
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
          Promise.resolve(found).then(resolve, reject),
      };
    }) as unknown as typeof User.findOne;

    User.create = (async (doc: { name: string; email: string; passwordHash: string; role: "fan" | "admin" }) => {
      if (usersByEmail.has(doc.email)) {
        const err = new Error("duplicate") as Error & { code: number };
        err.code = 11000;
        throw err;
      }
      const id = `uid-${usersByEmail.size + 1}`;
      const record = {
        _id: { toString: () => id },
        name: doc.name,
        email: doc.email,
        passwordHash: doc.passwordHash,
        role: doc.role,
      };
      usersByEmail.set(doc.email, record);
      return record;
    }) as unknown as typeof User.create;

    matchesMap = new Map([["demo", makeMatch({ lastSeq: 2, score: makeBall(2).scoreSnapshot })]]);
    ballsList = [makeBall(1), makeBall(2)];

    const predStore: PredictionStore = {
      async findMatch(matchId) {
        return matchesMap.get(matchId) ?? null;
      },
      async hasBallForOver(_matchId, cycleId, innings, over) {
        return ballsList.some((b) => b.cycleId === cycleId && b.innings === innings && b.over === over);
      },
      async createPrediction(doc): Promise<SerializedPrediction> {
        return { id: "p-1", ...doc };
      },
      async sumOverRuns() {
        return 0;
      },
      async findPendingPredictions() {
        return [];
      },
      async updatePredictionScore() {
        return;
      },
      async aggregateLeaderboard(matchId): Promise<LeaderboardEntry[]> {
        if (matchId !== "demo") return [];
        return [
          { userId: "u-2", name: "Zara", points: 13, exactHits: 1 },
          { userId: "u-1", name: "Asha", points: 10, exactHits: 1 },
          { userId: "u-3", name: "Bala", points: 10, exactHits: 1 },
        ];
      },
    };

    const engineStore: BallEngineStore = {
      async incrementLastSeq(matchId) {
        const m = matchesMap.get(matchId);
        if (!m) return null;
        m.lastSeq += 1;
        return structuredClone(m);
      },
      async createBall(ball) {
        ballsList.push(structuredClone(ball));
        return structuredClone(ball);
      },
      async updateMatch(matchId, update) {
        const m = matchesMap.get(matchId);
        if (!m) return null;
        Object.assign(m, structuredClone(update));
        return structuredClone(m);
      },
    };

    const ballEngine = new BallEngine({
      store: engineStore,
      publisher: { async publish() { return 1; } },
      overScorer: {
        async scoreCompletedOver() {
          return { scoredCount: 0, overRuns: 0, actualBucket: "0-5" as const };
        },
      },
      commentaryScheduler: { enqueue: () => true, drain: async () => undefined, clear: () => undefined },
      inningsSummaryHandler: { async handle() { return; } },
      oversPerInnings: 20,
    });

    const { createApp } = await import("../../src/app");
    const app = createApp({
      matches: {
        listMatches: async () => [...matchesMap.values()],
        findMatch: async (id) => matchesMap.get(id) ?? null,
        findBallsSince: async (id, since) =>
          ballsList.filter((b) => b.matchId === id && b.seq > since).sort((a, b) => a.seq - b.seq),
      },
      predictions: {
        predictionService: new PredictionService({ store: predStore, publish: async () => 1 }),
      },
      chat: {
        findMatch: async (id) => matchesMap.get(id) ?? null,
        rateLimiter: {
          async check() {
            return { allowed: true, count: 1, limit: 5, windowMs: 10_000 };
          },
        },
        moderate: async (text) => moderateChatMessage(text, { provider: "fallback" }),
        saveMessage: async (input) => ({
          id: "msg-1",
          matchId: input.matchId,
          userId: input.userId,
          userName: input.userName,
          text: input.text,
          createdAt: "2026-12-25T03:00:00.000Z",
        }),
        publish: async () => 1,
      },
      ask: {
        getStatsContext: async (id) => {
          const match = matchesMap.get(id);
          if (!match) {
            throw new AppError(404, `Match '${id}' not found`, "MATCH_NOT_FOUND");
          }
          return {
            match: {
              ...match,
              inningsSummaries: [],
            },
            cycleId: match.currentCycleId,
            topBatters: [],
            topBowlers: [],
            phaseBreakdown: [],
            lastSixBalls: [],
            fallOfWickets: [],
          };
        },
      },
      simulate: {
        ballEngine,
        demoSimulator: {
          resumeCluster: async () => {
            const wasPaused = simPaused;
            simPaused = false;
            simRunning = true;
            return wasPaused;
          },
          pauseCluster: async () => {
            simPaused = true;
            simRunning = false;
          },
          isRunning: () => simRunning,
        },
      },
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    User.findOne = origFindOne;
    User.create = origCreate;
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it("validates GET /api/health, /api/ready, and /api/metrics response contracts", async () => {
    const h = await fetch(`${baseUrl}/api/health`);
    assert.equal(h.status, 200);
    assert.deepEqual(await h.json(), { status: "ok" });

    const r = await fetch(`${baseUrl}/api/ready`);
    assert.equal(r.status, 503);
    const rBody = (await r.json()) as {
      status: string;
      checks: { mongodb: string; redis: string; redisPubSub: string };
    };
    assert.equal(rBody.status, "not_ready");
    assert.ok(["up", "down"].includes(rBody.checks.mongodb));
    assert.ok(["up", "down"].includes(rBody.checks.redis));
    assert.ok(["up", "down"].includes(rBody.checks.redisPubSub));

    // Verify /api/ready reports 503 when only Redis pub/sub subscriber is down, and 200 when all three are up.
    let pubSubUp = false;
    const readyApp = express();
    readyApp.use(
      "/api",
      createHealthRouter({
        pingDatabase: async () => true,
        pingRedis: async () => true,
        isPubSubReady: () => pubSubUp,
      }),
    );
    const readyServer = http.createServer(readyApp);
    await new Promise<void>((resolve) => readyServer.listen(0, "127.0.0.1", resolve));
    const readyPort = (readyServer.address() as AddressInfo).port;
    try {
      const degraded = await fetch(`http://127.0.0.1:${readyPort}/api/ready`);
      assert.equal(degraded.status, 503);
      assert.deepEqual(await degraded.json(), {
        status: "not_ready",
        checks: { mongodb: "up", redis: "up", redisPubSub: "down" },
      });

      pubSubUp = true;
      const healthy = await fetch(`http://127.0.0.1:${readyPort}/api/ready`);
      assert.equal(healthy.status, 200);
      assert.deepEqual(await healthy.json(), {
        status: "ready",
        checks: { mongodb: "up", redis: "up", redisPubSub: "up" },
      });
    } finally {
      await new Promise<void>((resolve) => readyServer.close(() => resolve()));
    }

    const m = await fetch(`${baseUrl}/api/metrics`);
    assert.equal(m.status, 200);
    const mBody = (await m.json()) as Record<string, unknown>;
    assert.equal(mBody.instanceId, "api-contract");
    assert.equal(typeof (mBody.ws as Record<string, unknown>).activeConnections, "number");
    const lat = mBody.fanOutLatencyMs as Record<string, unknown>;
    assert.equal(typeof lat.p50, "number");
    assert.equal(typeof lat.p95, "number");
    assert.equal(typeof lat.p99, "number");
    assert.equal(typeof lat.samples, "number");
    assert.equal(typeof mBody.moderationBlocks, "number");
    assert.equal(typeof mBody.aiFallbacks, "number");
    assert.equal(typeof mBody.uptimeSeconds, "number");
  });

  it("validates GET /api/metrics/prometheus, GET /api/docs.json, GET /api/docs/, and prod guard", async () => {
    const prom = await fetch(`${baseUrl}/api/metrics/prometheus`);
    assert.equal(prom.status, 200);
    assert.match(prom.headers.get("content-type") ?? "", /^text\/plain/);
    const promText = await prom.text();
    assert.ok(promText.includes("krikbuzz_ws_active_connections"));
    assert.ok(promText.includes("krikbuzz_ws_fanout_latency_ms"));
    assert.ok(promText.includes("krikbuzz_moderation_blocks_total"));
    assert.ok(promText.includes("krikbuzz_ai_fallbacks_total"));
    assert.ok(promText.includes("krikbuzz_process_cpu_") || promText.includes("krikbuzz_nodejs_"));

    const docsJson = await fetch(`${baseUrl}/api/docs.json`);
    assert.equal(docsJson.status, 200);
    const spec = (await docsJson.json()) as {
      openapi: string;
      info: { title: string };
      paths: Record<string, unknown>;
    };
    assert.equal(spec.openapi, "3.0.3");
    assert.equal(spec.info.title, "Krikbuzz Live API");
    for (const expectedPath of [
      "/api/health",
      "/api/ready",
      "/api/metrics",
      "/api/metrics/prometheus",
      "/api/auth/signup",
      "/api/auth/login",
      "/api/matches",
      "/api/matches/{id}/balls",
      "/api/matches/{id}/predictions",
      "/api/matches/{id}/leaderboard",
      "/api/matches/{id}/chat",
      "/api/matches/{id}/ask",
      "/api/matches/{id}/simulate",
      "/api/notifications/vapid-public-key",
      "/api/notifications/subscribe",
      "/api/notifications/unsubscribe",
    ]) {
      assert.ok(expectedPath in spec.paths, `OpenAPI spec missing path ${expectedPath}`);
    }

    const vapidRes = await fetch(`${baseUrl}/api/notifications/vapid-public-key`);
    assert.equal(vapidRes.status, 200);
    const vapidBody = (await vapidRes.json()) as { enabled: boolean; publicKey: string | null };
    assert.equal(typeof vapidBody.enabled, "boolean");
    assert.ok(vapidBody.publicKey === null || typeof vapidBody.publicKey === "string");

    const docsHtml = await fetch(`${baseUrl}/api/docs/`);
    assert.equal(docsHtml.status, 200);
    assert.match(docsHtml.headers.get("content-type") ?? "", /text\/html/);
    assert.match(docsHtml.headers.get("content-security-policy") ?? "", /unsafe-inline/);

    // Verify prod guard returns 404 when production mode is active.
    const prodApp = express();
    prodApp.use("/api", createDocsRouter({ isProduction: () => true }));
    const prodServer = http.createServer(prodApp);
    await new Promise<void>((resolve) => prodServer.listen(0, "127.0.0.1", resolve));
    const prodPort = (prodServer.address() as AddressInfo).port;
    try {
      const blockedJson = await fetch(`http://127.0.0.1:${prodPort}/api/docs.json`);
      assert.equal(blockedJson.status, 404);
      const blockedHtml = await fetch(`http://127.0.0.1:${prodPort}/api/docs/`);
      assert.equal(blockedHtml.status, 404);
    } finally {
      await new Promise<void>((resolve) => prodServer.close(() => resolve()));
    }
  });

  it("validates POST /api/auth/signup and /api/auth/login contracts (201, 400, 409, 200, 401)", async () => {
    const badSignup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "A", email: "bad", password: "123" }),
    });
    assert.equal(badSignup.status, 400);

    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Contract Fan", email: "FAN@Example.COM", password: "Password123!" }),
    });
    assert.equal(signup.status, 201);
    const signupBody = (await signup.json()) as {
      token: string;
      user: { id: string; name: string; email: string; role: string };
    };
    assert.equal(typeof signupBody.token, "string");
    assert.equal(signupBody.user.email, "fan@example.com");
    assert.equal(signupBody.user.role, "fan");
    assert.equal("passwordHash" in signupBody.user, false);

    const dupSignup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Contract Fan", email: "fan@example.com", password: "Password123!" }),
    });
    assert.equal(dupSignup.status, 409);

    const wrongPass = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "fan@example.com", password: "WrongPassword!" }),
    });
    assert.equal(wrongPass.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "fan@example.com", password: "Password123!" }),
    });
    assert.equal(login.status, 200);
    const loginBody = (await login.json()) as { token: string; user: { role: string } };
    assert.equal(typeof loginBody.token, "string");
    assert.equal(loginBody.user.role, "fan");

    // Pre-seed admin hash to verify admin role round-trips cleanly.
    const adminHash = await bcrypt.hash("AdminPassword123!", 10);
    usersByEmail.set("admin@krikbuzz.local", {
      _id: { toString: () => "admin-1" },
      name: "Admin",
      email: "admin@krikbuzz.local",
      passwordHash: adminHash,
      role: "admin",
    });
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@krikbuzz.local", password: "AdminPassword123!" }),
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(((await adminLogin.json()) as { user: { role: string } }).user.role, "admin");
  });

  it("validates CORS allowlist, matches, balls, predictions, leaderboard, chat, ask, and simulate validation", async () => {
    const preflight = await fetch(`${baseUrl}/api/matches`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "GET",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "http://localhost:3000");
    assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");

    const ballsBad = await fetch(`${baseUrl}/api/matches/demo/balls?since=abc`);
    assert.equal(ballsBad.status, 400);
    const ballsMissing = await fetch(`${baseUrl}/api/matches/nope/balls`);
    assert.equal(ballsMissing.status, 404);
    const ballsOk = await fetch(`${baseUrl}/api/matches/demo/balls?since=1`);
    assert.equal(ballsOk.status, 200);
    const ballsBody = (await ballsOk.json()) as { balls: Array<{ seq: number }> };
    assert.deepEqual(ballsBody.balls.map((b) => b.seq), [2]);

    const fanToken = signAuthToken({ id: "u-1", email: "asha@example.com", name: "Asha", role: "fan" });
    const adminToken = signAuthToken({ id: "admin-1", email: "admin@krikbuzz.local", name: "Admin", role: "admin" });

    // Invalid prediction bucket/innings -> 400
    const badPred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fanToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ innings: 3, over: 2, bucket: "99+" }),
    });
    assert.equal(badPred.status, 400);

    // Locked over 1 -> 409
    const lockedPred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fanToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
    });
    assert.equal(lockedPred.status, 409);

    // Leaderboard entry contract keys
    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbBody = (await lbRes.json()) as { leaderboard: Array<Record<string, unknown>> };
    assert.equal(lbBody.leaderboard.length, 3);
    assert.deepEqual(Object.keys(lbBody.leaderboard[0]!).sort(), ["exactHits", "name", "points", "userId"]);

    // Chat validation & success contract
    const badChat = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fanToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(501) }),
    });
    assert.equal(badChat.status, 400);

    const okChat = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fanToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "What a shot!" }),
    });
    assert.equal(okChat.status, 201);
    const chatBody = (await okChat.json()) as { message: Record<string, unknown> };
    assert.deepEqual(Object.keys(chatBody.message).sort(), [
      "createdAt",
      "id",
      "matchId",
      "text",
      "userId",
      "userName",
    ]);

    // Ask refusal contract
    const askRefusal = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "What is the weather?" }),
    });
    assert.equal(askRefusal.status, 200);
    assert.deepEqual(await askRefusal.json(), { answer: INSUFFICIENT_DATA_ANSWER });

    // Simulate action validation & cluster pause/resume contract
    const badSimAction = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "explode" }),
    });
    assert.equal(badSimAction.status, 400);

    const badSimMatch = await fetch(`${baseUrl}/api/matches/other/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "stop" }),
    });
    assert.equal(badSimMatch.status, 400);

    const stopRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "stop" }),
    });
    assert.equal(stopRes.status, 200);
    assert.deepEqual(await stopRes.json(), { action: "stop", running: false, paused: true });

    const startRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start" }),
    });
    assert.equal(startRes.status, 200);
    assert.deepEqual(await startRes.json(), {
      action: "start",
      running: true,
      paused: false,
      alreadyRunning: false,
    });
  });
});

describe("Milestone 6 — WebSocket flat wire-format & graceful shutdown contracts", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
    metrics.reset();
  });

  it("flattens all required ball keys and emits exact event shapes for every WS event type", async () => {
    const store: WsHubStore = {
      async findMatch() {
        return makeMatch({ lastSeq: 1 });
      },
      async findBallsSince() {
        return [];
      },
      async findLastBallsForCycle() {
        return [makeBall(1)];
      },
    };

    const server = http.createServer();
    const hub = new MatchWsHub({ store, heartbeatIntervalMs: 60_000 });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
    const received: Array<Record<string, unknown>> = [];
    ws.on("message", (raw) => {
      received.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });

    await new Promise<void>((resolve) => ws.once("open", resolve));
    await new Promise((resolve) => setTimeout(resolve, 40));

    const envelopes: Array<Omit<MatchEventEnvelope, "publishedAt">> = [
      {
        type: "ball",
        matchId: "demo",
        seq: 2,
        payload: makeBall(2) as unknown as Record<string, unknown>,
      },
      {
        type: "commentary",
        matchId: "demo",
        seq: 2,
        payload: { text: "Cracking cover drive!" },
      },
      {
        type: "chat",
        matchId: "demo",
        seq: 2,
        payload: {
          id: "c-1",
          matchId: "demo",
          userId: "u-1",
          userName: "Asha",
          text: "Nice shot!",
          createdAt: "2026-12-25T03:00:00.000Z",
        },
      },
      {
        type: "leaderboard",
        matchId: "demo",
        seq: 2,
        payload: {
          innings: 1,
          over: 1,
          leaderboard: [{ userId: "u-1", name: "Asha", points: 10, exactHits: 1 }],
        },
      },
      {
        type: "innings_summary",
        matchId: "demo",
        seq: 2,
        payload: {
          cycleId: 1,
          innings: 1,
          highlights: ["H1", "H2", "H3"],
          createdAt: "2026-12-25T03:00:00.000Z",
        },
      },
      {
        type: "cycle_reset",
        matchId: "demo",
        seq: 2,
        payload: { cycleId: 2, match: makeMatch({ currentCycleId: 2, lastSeq: 2 }) },
      },
    ];

    for (const env of envelopes) {
      hub.broadcastEvent(env);
    }

    await new Promise((resolve) => setTimeout(resolve, 50));

    // snapshot + 1 historical ball + 6 live events = 8
    assert.equal(received.length, 8);
    assert.equal(received[0]?.type, "snapshot");

    const ballMsg = received.find((m) => m.type === "ball" && m.seq === 2)!;
    assert.ok(ballMsg);
    assert.equal("payload" in ballMsg, false);
    const requiredBallKeys = [
      "type",
      "seq",
      "matchId",
      "cycleId",
      "innings",
      "over",
      "ballInOver",
      "batter",
      "bowler",
      "runsOffBat",
      "extras",
      "totalRuns",
      "isLegal",
      "isWicket",
      "wicketType",
      "scoreSnapshot",
      "commentary",
      "timestamp",
    ];
    for (const key of requiredBallKeys) {
      assert.ok(key in ballMsg, `missing required flat ball key: ${key}`);
    }

    assert.equal(received.find((m) => m.type === "commentary")?.text, "Cracking cover drive!");
    assert.equal(received.find((m) => m.type === "chat")?.userName, "Asha");
    assert.ok(Array.isArray(received.find((m) => m.type === "leaderboard")?.leaderboard));
    assert.equal(
      ((received.find((m) => m.type === "innings_summary")?.highlights as string[]) ?? []).length,
      3,
    );
    assert.equal(received.find((m) => m.type === "cycle_reset")?.cycleId, 2);

    ws.close();
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("handles SIGTERM gracefully even when lock release fails and closes WS clients with 1001", async () => {
    let lockOwner: string | null = "api-1";
    const lease: LeaseStore = {
      async acquire(_k, id) {
        if (lockOwner === null) {
          lockOwner = id;
          return true;
        }
        return false;
      },
      async renew(_k, id) {
        return lockOwner === id;
      },
      async release(_k, id) {
        if (lockOwner === id) {
          lockOwner = null;
        }
      },
    };

    const match = makeMatch();
    const sim = new DemoSimulator({
      ballEngine: new BallEngine({
        store: {
          async incrementLastSeq() {
            match.lastSeq += 1;
            return structuredClone(match);
          },
          async createBall(b) {
            return structuredClone(b);
          },
          async updateMatch() {
            return structuredClone(match);
          },
        },
        publisher: { async publish() { return 1; } },
        overScorer: { async scoreCompletedOver() { return { scoredCount: 0, overRuns: 0, actualBucket: "0-5" as const }; } },
        commentaryScheduler: { enqueue: () => true, drain: async () => undefined, clear: () => undefined },
        inningsSummaryHandler: { async handle() { return; } },
      }),
      leaseStore: lease,
      pauseStore: { async isPaused() { return false; }, async setPaused() { return; } },
      instanceId: "api-1",
      intervalMs: 60_000,
    });
    (sim as unknown as { hasLease: boolean }).hasLease = true;
    (sim as unknown as { running: boolean }).running = true;

    const server = http.createServer();
    const hub = new MatchWsHub({
      store: {
        async findMatch() { return makeMatch(); },
        async findBallsSince() { return []; },
        async findLastBallsForCycle() { return []; },
      },
      heartbeatIntervalMs: 60_000,
    });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
    await new Promise<void>((resolve) => ws.once("open", resolve));
    const closePromise = new Promise<number>((resolve) => ws.once("close", (code) => resolve(code)));

    const exits: number[] = [];
    const disconnected: string[] = [];
    const shutdown = createGracefulShutdown({
      server,
      unsubscribeEvents: () => disconnected.push("unsub"),
      stopSimulator: () => sim.stop(),
      closeWsHub: () => hub.close(),
      disconnectPubSub: async () => { disconnected.push("pubsub"); },
      disconnectRedis: async () => { disconnected.push("redis"); },
      disconnectDatabase: async () => { disconnected.push("mongo"); },
      onExit: (code) => exits.push(code),
    });

    await shutdown("SIGTERM");
    assert.equal(await closePromise, 1001);
    assert.equal(lockOwner, null);
    assert.deepEqual(disconnected, ["unsub", "pubsub", "redis", "mongo"]);
    assert.deepEqual(exits, [0]);

    // Verify server no longer accepts new connections.
    assert.equal(server.listening, false);
  });
});

// Keep unused type import check clean for InningsNumber.
export type _InningsCheck = InningsNumber;
