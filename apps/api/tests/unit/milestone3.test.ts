import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import WebSocket from "ws";
import { createGracefulShutdown } from "../../src/index";
import { signAuthToken } from "../../src/middleware/auth";
import { AppError } from "../../src/middleware/errorHandler";
import type { IBall } from "../../src/models/Ball";
import type { IMatch, InningsNumber } from "../../src/models/Match";
import type { IPrediction, PredictionBucket, PredictionPoints } from "../../src/models/Prediction";
import { moderateChatMessage } from "../../src/services/ai";
import { chatRateLimitKey, type ChatRateLimiter } from "../../src/middleware/rateLimit";
import { metrics } from "../../src/services/metrics.service";
import {
  PredictionService,
  type LeaderboardEntry,
  type PredictionStore,
  type SerializedPrediction,
} from "../../src/services/prediction.service";
import type { MatchEventEnvelope } from "../../src/services/pubsub.service";
import { createEmptyScore, runsToBucket, scorePredictionBucket } from "../../src/services/scoring.service";
import {
  BallEngine,
  DemoSimulator,
  type BallEnginePublisher,
  type BallEngineStore,
  type LeaseStore,
} from "../../src/services/simulator";
import { MatchWsHub, type WsHubStore } from "../../src/ws/hub";

const TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  PORT: "4097",
  INSTANCE_ID: "api-test-m3",
  LOG_LEVEL: "silent",
  MONGODB_URI: "mongodb://127.0.0.1:27017/krikbuzz_test",
  REDIS_URL: "redis://127.0.0.1:6379",
  CORS_ORIGINS: "http://localhost:3000",
  JWT_SECRET: "super-secret-test-key-that-is-at-least-32-chars",
  JWT_ISSUER: "krikbuzz-live-api",
  JWT_AUDIENCE: "krikbuzz-live-client",
  JWT_EXPIRES_IN: "1h",
  BCRYPT_ROUNDS: "10",
  ADMIN_NAME: "Test Admin",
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

class InMemoryPredictionStore implements PredictionStore {
  matches = new Map<string, IMatch>();
  balls: IBall[] = [];
  predictions: SerializedPrediction[] = [];
  userNames = new Map<string, string>();
  private nextId = 1;

  constructor(initialMatch: IMatch) {
    this.matches.set(initialMatch.matchId, structuredClone(initialMatch));
  }

  async findMatch(matchId: string): Promise<IMatch | null> {
    const match = this.matches.get(matchId);
    return match ? structuredClone(match) : null;
  }

  async hasBallForOver(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<boolean> {
    return this.balls.some(
      (b) => b.matchId === matchId && b.cycleId === cycleId && b.innings === innings && b.over === over,
    );
  }

  async createPrediction(
    doc: Omit<IPrediction, "userId"> & { userId: string },
  ): Promise<SerializedPrediction> {
    const exists = this.predictions.some(
      (p) =>
        p.matchId === doc.matchId &&
        p.cycleId === doc.cycleId &&
        p.userId === doc.userId &&
        p.innings === doc.innings &&
        p.over === doc.over,
    );
    if (exists) {
      const err = new Error("duplicate key") as Error & { code: number };
      err.code = 11000;
      throw err;
    }
    const created: SerializedPrediction = {
      id: `pred-${this.nextId++}`,
      matchId: doc.matchId,
      cycleId: doc.cycleId,
      userId: doc.userId,
      innings: doc.innings,
      over: doc.over,
      bucket: doc.bucket,
      status: doc.status,
      points: doc.points,
    };
    this.predictions.push(created);
    return structuredClone(created);
  }

  async sumOverRuns(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<number> {
    return this.balls
      .filter(
        (b) =>
          b.matchId === matchId && b.cycleId === cycleId && b.innings === innings && b.over === over,
      )
      .reduce((sum, b) => sum + b.totalRuns, 0);
  }

  async findPendingPredictions(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<SerializedPrediction[]> {
    return this.predictions
      .filter(
        (p) =>
          p.matchId === matchId &&
          p.cycleId === cycleId &&
          p.innings === innings &&
          p.over === over &&
          p.status === "pending",
      )
      .map((p) => structuredClone(p));
  }

  async updatePredictionScore(id: string, points: PredictionPoints): Promise<void> {
    const target = this.predictions.find((p) => p.id === id);
    if (target) {
      target.status = "scored";
      target.points = points;
    }
  }

  async aggregateLeaderboard(matchId: string, cycleId?: number): Promise<LeaderboardEntry[]> {
    const buckets = new Map<string, { points: number; exactHits: number }>();
    for (const p of this.predictions) {
      if (p.matchId !== matchId || p.status !== "scored") continue;
      if (cycleId !== undefined && p.cycleId !== cycleId) continue;
      const entry = buckets.get(p.userId) ?? { points: 0, exactHits: 0 };
      entry.points += p.points;
      if (p.points === 10) entry.exactHits += 1;
      buckets.set(p.userId, entry);
    }

    return [...buckets.entries()]
      .map(([userId, stats]) => ({
        userId,
        name: this.userNames.get(userId) ?? "Unknown",
        points: stats.points,
        exactHits: stats.exactHits,
      }))
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.exactHits !== a.exactHits) return b.exactHits - a.exactHits;
        return a.name.localeCompare(b.name);
      });
  }
}

class InMemoryEngineStore implements BallEngineStore {
  constructor(private readonly predStore: InMemoryPredictionStore) {}

  async incrementLastSeq(matchId: string): Promise<IMatch | null> {
    const match = this.predStore.matches.get(matchId);
    if (!match) return null;
    match.lastSeq += 1;
    return structuredClone(match);
  }

  async createBall(ball: IBall): Promise<IBall> {
    const copy = structuredClone(ball);
    this.predStore.balls.push(copy);
    return copy;
  }

  async updateMatch(matchId: string, update: Partial<IMatch>): Promise<IMatch | null> {
    const match = this.predStore.matches.get(matchId);
    if (!match) return null;
    Object.assign(match, structuredClone(update));
    return structuredClone(match);
  }
}

class InMemoryChatRateLimiter implements ChatRateLimiter {
  private readonly counts = new Map<string, number>();

  constructor(
    private readonly limit = 5,
    private readonly windowMs = 10_000,
  ) {}

  async check(matchId: string, userId: string) {
    const key = chatRateLimitKey(matchId, userId);
    const current = this.counts.get(key) ?? 0;
    if (current >= this.limit) {
      return {
        allowed: false,
        count: current,
        limit: this.limit,
        windowMs: this.windowMs,
        retryAfterMs: 4200,
      };
    }
    this.counts.set(key, current + 1);
    return { allowed: true, count: current + 1, limit: this.limit, windowMs: this.windowMs };
  }
}

describe("Milestone 3 — prediction bucket math", () => {
  it("maps runs to buckets and scores exact (10), adjacent (3), and miss (0)", () => {
    assert.equal(runsToBucket(0), "0-5");
    assert.equal(runsToBucket(5), "0-5");
    assert.equal(runsToBucket(6), "6-10");
    assert.equal(runsToBucket(10), "6-10");
    assert.equal(runsToBucket(11), "11+");
    assert.equal(runsToBucket(24), "11+");

    assert.equal(scorePredictionBucket("0-5", "0-5"), 10);
    assert.equal(scorePredictionBucket("6-10", "6-10"), 10);
    assert.equal(scorePredictionBucket("11+", "11+"), 10);

    assert.equal(scorePredictionBucket("0-5", "6-10"), 3);
    assert.equal(scorePredictionBucket("6-10", "0-5"), 3);
    assert.equal(scorePredictionBucket("6-10", "11+"), 3);
    assert.equal(scorePredictionBucket("11+", "6-10"), 3);

    assert.equal(scorePredictionBucket("0-5", "11+"), 0);
    assert.equal(scorePredictionBucket("11+", "0-5"), 0);
  });
});

describe("Milestone 3 — PredictionService over-locking, scoring & leaderboard", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
  });

  it("stamps cycleId server-side and rejects locked/completed/duplicate predictions with 409", async () => {
    const store = new InMemoryPredictionStore(makeMatch({ currentCycleId: 3, innings: 2 }));
    const service = new PredictionService({ store, publish: async () => 1 });

    // Valid prediction stamped with cycleId=3
    const p1 = await service.placePrediction({
      matchId: "demo",
      userId: "user-1",
      innings: 2,
      over: 1,
      bucket: "6-10",
    });
    assert.equal(p1.cycleId, 3);
    assert.equal(p1.status, "pending");

    // Duplicate prediction -> 409
    await assert.rejects(
      () =>
        service.placePrediction({
          matchId: "demo",
          userId: "user-1",
          innings: 2,
          over: 1,
          bucket: "11+",
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 409,
    );

    // Earlier innings -> 409
    await assert.rejects(
      () =>
        service.placePrediction({
          matchId: "demo",
          userId: "user-2",
          innings: 1,
          over: 1,
          bucket: "0-5",
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 409,
    );

    // Wide-only ball already bowled in over 1 (legalBalls still 0) -> 409
    store.balls.push({
      matchId: "demo",
      cycleId: 3,
      seq: 1,
      innings: 2,
      over: 1,
      ballInOver: null,
      batter: "T. Head",
      bowler: "J. Bumrah",
      runsOffBat: 0,
      extras: { type: "wide", runs: 1 },
      totalRuns: 1,
      isLegal: false,
      isWicket: false,
      wicketType: null,
      scoreSnapshot: { runs: 1, wickets: 0, legalBalls: 0, oversDisplay: "0.0", runRate: 0 },
      commentary: null,
      timestamp: new Date(),
    });
    await assert.rejects(
      () =>
        service.placePrediction({
          matchId: "demo",
          userId: "user-2",
          innings: 2,
          over: 1,
          bucket: "0-5",
        }),
      (err: unknown) => err instanceof AppError && err.statusCode === 409,
    );

    // Upcoming over 2 still allowed
    const p2 = await service.placePrediction({
      matchId: "demo",
      userId: "user-2",
      innings: 2,
      over: 2,
      bucket: "11+",
    });
    assert.equal(p2.over, 2);
  });

  it("auto-scores predictions on 6th legal ball (including extras) and aggregates all vs current cycle leaderboard", async () => {
    const store = new InMemoryPredictionStore(makeMatch({ currentCycleId: 2, innings: 1 }));
    store.userNames.set("u-exact", "Asha");
    store.userNames.set("u-adj", "Ravi");
    store.userNames.set("u-miss", "Vikram");

    // Pre-seed cycle 1 scored prediction for Ravi (10 pts, 1 exact hit).
    store.predictions.push({
      id: "old-1",
      matchId: "demo",
      cycleId: 1,
      userId: "u-adj",
      innings: 1,
      over: 1,
      bucket: "6-10",
      status: "scored",
      points: 10,
    });

    const published: Array<Omit<MatchEventEnvelope, "publishedAt">> = [];
    const publish = async (env: Omit<MatchEventEnvelope, "publishedAt">) => {
      published.push(env);
      return 1;
    };
    const predService = new PredictionService({ store, publish });
    const engine = new BallEngine({
      store: new InMemoryEngineStore(store),
      publisher: { publish } satisfies BallEnginePublisher,
      overScorer: predService,
      commentaryScheduler: { enqueue: () => true, drain: async () => undefined, clear: () => undefined },
      inningsSummaryHandler: { handle: async () => undefined },
      oversPerInnings: 20,
    });

    await predService.placePrediction({ matchId: "demo", userId: "u-exact", innings: 1, over: 1, bucket: "6-10" });
    await predService.placePrediction({ matchId: "demo", userId: "u-adj", innings: 1, over: 1, bucket: "11+" });
    // Note: over 1 runs will be: 1 (wide) + 1+1+1+2+1+1 = 8 runs -> bucket "6-10"
    await engine.advanceBall("demo", {
      runsOffBat: 0,
      extras: { type: "wide", runs: 1 },
      isWicket: false,
      wicketType: null,
    });
    const legalRuns = [1, 1, 1, 2, 1, 1];
    for (let i = 0; i < legalRuns.length; i += 1) {
      await engine.advanceBall("demo", {
        runsOffBat: legalRuns[i]!,
        extras: { type: "none", runs: 0 },
        isWicket: false,
        wicketType: null,
      });
      if (i < 5) {
        assert.equal(published.some((e) => e.type === "leaderboard"), false);
      }
    }

    const lbEvent = published.find((e) => e.type === "leaderboard");
    assert.ok(lbEvent);
    assert.equal(lbEvent.payload.overRuns, 8);
    assert.equal(lbEvent.payload.actualBucket, "6-10");
    assert.equal(lbEvent.payload.scoredCount, 2);

    // All cycles leaderboard: Ravi (10 + 3 = 13, 1 exact), Asha (10, 1 exact)
    const allLb = await predService.getLeaderboard("demo", "all");
    assert.deepEqual(allLb, [
      { userId: "u-adj", name: "Ravi", points: 13, exactHits: 1 },
      { userId: "u-exact", name: "Asha", points: 10, exactHits: 1 },
    ]);

    // Current cycle leaderboard: Asha (10, 1 exact), Ravi (3, 0 exact)
    const curLb = await predService.getLeaderboard("demo", "current");
    assert.deepEqual(curLb, [
      { userId: "u-exact", name: "Asha", points: 10, exactHits: 1 },
      { userId: "u-adj", name: "Ravi", points: 3, exactHits: 0 },
    ]);
  });
});

describe("Milestone 3 — sync AI moderation", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
    metrics.reset();
  });

  it("blocks abusive content via regex, supports LLM binary classifier, and falls back on error", async () => {
    const blocked = await moderateChatMessage("what a bullshit call");
    assert.equal(blocked.decision, "BLOCK");
    assert.equal(blocked.source, "regex");

    const llmBlocked = await moderateChatMessage("subtle harassment", {
      provider: "gemini",
      classifier: async () => "BLOCK",
    });
    assert.equal(llmBlocked.decision, "BLOCK");
    assert.equal(llmBlocked.source, "gemini");

    const fallbacksBefore = metrics.snapshot().aiFallbacks;
    const llmError = await moderateChatMessage("Great cover drive!", {
      provider: "gemini",
      classifier: async () => {
        throw new Error("timeout");
      },
    });
    assert.equal(llmError.decision, "ALLOW");
    assert.equal(llmError.source, "fallback");
    assert.equal(metrics.snapshot().aiFallbacks, fallbacksBefore + 1);
  });
});

describe("Milestone 3 — predictions, leaderboard & chat HTTP routes", () => {
  let server: http.Server;
  let baseUrl: string;
  const savedMessages: Array<{ text: string; userId: string }> = [];
  const publishedEvents: Array<Omit<MatchEventEnvelope, "publishedAt">> = [];

  before(async () => {
    Object.assign(process.env, TEST_ENV);
    metrics.reset();
    const { createApp } = await import("../../src/app");
    const store = new InMemoryPredictionStore(makeMatch({ currentCycleId: 1, innings: 1 }));
    store.userNames.set("fan-1", "Asha");
    store.predictions.push({
      id: "scored-1",
      matchId: "demo",
      cycleId: 1,
      userId: "fan-1",
      innings: 1,
      over: 1,
      bucket: "6-10" as PredictionBucket,
      status: "scored",
      points: 10,
    });

    const predictionService = new PredictionService({
      store,
      publish: async (env) => {
        publishedEvents.push(env);
        return 1;
      },
    });

    const app = createApp({
      predictions: { predictionService },
      chat: {
        findMatch: async (matchId) => store.matches.get(matchId) ?? null,
        rateLimiter: new InMemoryChatRateLimiter(5, 10_000),
        moderate: async (text) => moderateChatMessage(text, { provider: "fallback" }),
        saveMessage: async (input) => {
          savedMessages.push({ text: input.text, userId: input.userId });
          return {
            id: `chat-${savedMessages.length}`,
            matchId: input.matchId,
            userId: input.userId,
            userName: input.userName,
            text: input.text,
            createdAt: new Date().toISOString(),
          };
        },
        publish: async (env) => {
          publishedEvents.push(env);
          return 1;
        },
      },
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it("serves prediction creation (401/201/409) and leaderboard (200/404)", async () => {
    const token = signAuthToken({ id: "fan-1", email: "asha@example.com", name: "Asha", role: "fan" });

    assert.equal(
      (
        await fetch(`${baseUrl}/api/matches/demo/predictions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ innings: 1, over: 2, bucket: "6-10" }),
        })
      ).status,
      401,
    );

    const createRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ innings: 1, over: 2, bucket: "6-10" }),
    });
    assert.equal(createRes.status, 201);

    // Duplicate -> 409
    const dupRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ innings: 1, over: 2, bucket: "11+" }),
    });
    assert.equal(dupRes.status, 409);

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard?cycle=current`);
    assert.equal(lbRes.status, 200);
    assert.deepEqual(await lbRes.json(), {
      leaderboard: [{ userId: "fan-1", name: "Asha", points: 10, exactHits: 1 }],
    });

    assert.equal((await fetch(`${baseUrl}/api/matches/missing/leaderboard`)).status, 404);
  });

  it("enforces chat auth (401), sync moderation (422, no save/publish), and rate limit (5/10s -> 429)", async () => {
    const token = signAuthToken({ id: "fan-chat", email: "chat@example.com", name: "Chat Fan", role: "fan" });

    assert.equal(
      (
        await fetch(`${baseUrl}/api/matches/demo/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: "hello" }),
        })
      ).status,
      401,
    );

    // Blocked message (422) must NOT be saved or published, and increments moderationBlocks
    const blockedRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "you total idiot" }),
    });
    assert.equal(blockedRes.status, 422);
    assert.ok(blockedRes.headers.get("x-request-id"));
    const blockedBody = (await blockedRes.json()) as Record<string, unknown>;
    assert.equal(blockedBody.code, "CHAT_MODERATION_BLOCKED");
    assert.equal(typeof blockedBody.error, "string");
    assert.equal(typeof blockedBody.requestId, "string");
    assert.equal("stack" in blockedBody, false);
    assert.equal(savedMessages.length, 0);
    assert.equal(publishedEvents.filter((e) => e.type === "chat").length, 0);
    assert.equal(metrics.snapshot().moderationBlocks, 1);

    // Next 4 valid messages succeed (total 5 counted in rate limit window including blocked attempt)
    for (let i = 1; i <= 4; i += 1) {
      const okRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ text: `Great shot #${i}!` }),
      });
      assert.equal(okRes.status, 201);
    }

    assert.equal(savedMessages.length, 4);
    assert.equal(publishedEvents.filter((e) => e.type === "chat").length, 4);

    // 6th attempt hits distributed rate limit -> 429 with Retry-After header & clean body
    const rateLimitedRes = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: "one too many" }),
    });
    assert.equal(rateLimitedRes.status, 429);
    assert.ok(rateLimitedRes.headers.get("x-request-id"));
    assert.equal(rateLimitedRes.headers.get("retry-after"), "5");
    const rlBody = (await rateLimitedRes.json()) as {
      error: string;
      code: string;
      requestId: string;
      details?: { retryAfterSeconds?: number };
    };
    assert.equal(rlBody.code, "CHAT_RATE_LIMITED");
    assert.equal(rlBody.details?.retryAfterSeconds, 5);
    assert.equal(typeof rlBody.requestId, "string");
    assert.equal("stack" in rlBody, false);
    assert.equal(savedMessages.length, 4);
  });
});

describe("Milestone 3 audit — graceful SIGTERM/SIGINT shutdown", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
  });

  it("releases simulator lock, closes WS clients with 1001, disconnects clients, and exits 0 idempotently", async () => {
    const steps: string[] = [];
    let lockOwner: string | null = null;
    const leaseStore: LeaseStore = {
      async acquire(_key, ownerId) {
        if (lockOwner === null) {
          lockOwner = ownerId;
          return true;
        }
        return false;
      },
      async renew(_key, ownerId) {
        return lockOwner === ownerId;
      },
      async release(_key, ownerId) {
        if (lockOwner === ownerId) {
          lockOwner = null;
          steps.push("lock_released");
        }
      },
    };

    const predStore = new InMemoryPredictionStore(makeMatch());
    const sim = new DemoSimulator({
      ballEngine: new BallEngine({
        store: new InMemoryEngineStore(predStore),
        publisher: { async publish() { return 1; } },
        overScorer: {
          async scoreCompletedOver() {
            return { scoredCount: 0, overRuns: 0, actualBucket: "0-5" as const };
          },
        },
        commentaryScheduler: { enqueue: () => true, drain: async () => undefined, clear: () => undefined },
        inningsSummaryHandler: { handle: async () => undefined },
        oversPerInnings: 20,
      }),
      leaseStore,
      pauseStore: {
        async isPaused() {
          return false;
        },
        async setPaused() {
          return;
        },
      },
      instanceId: "api-shutdown-test",
      intervalMs: 60_000,
    });
    (sim as unknown as { running: boolean }).running = true;
    assert.equal(await sim.tick(), true);
    assert.equal(lockOwner, "api-shutdown-test");

    const wsStore: WsHubStore = {
      async findMatch() {
        return makeMatch();
      },
      async findBallsSince() {
        return [];
      },
      async findLastBallsForCycle() {
        return [];
      },
    };

    const server = http.createServer();
    const hub = new MatchWsHub({ store: wsStore, heartbeatIntervalMs: 60_000 });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
    await new Promise<void>((resolve) => ws.once("open", resolve));
    await new Promise((resolve) => setTimeout(resolve, 25));

    const closeCodePromise = new Promise<number>((resolve) => {
      ws.once("close", (code) => resolve(code));
    });

    const exitCodes: number[] = [];
    const shutdown = createGracefulShutdown({
      server,
      unsubscribeEvents: () => {
        steps.push("unsubscribed");
      },
      stopSimulator: async () => {
        await sim.stop();
        steps.push("sim_stopped");
      },
      closeWsHub: async () => {
        await hub.close();
        steps.push("ws_closed");
      },
      disconnectPubSub: async () => {
        steps.push("pubsub_disconnected");
      },
      disconnectRedis: async () => {
        steps.push("redis_disconnected");
      },
      disconnectDatabase: async () => {
        steps.push("db_disconnected");
      },
      onExit: (code) => {
        exitCodes.push(code);
      },
    });

    await Promise.all([shutdown("SIGTERM"), shutdown("SIGINT")]);

    const closeCode = await closeCodePromise;
    assert.equal(closeCode, 1001);
    assert.equal(lockOwner, null);
    assert.deepEqual(exitCodes, [0]);
    assert.equal(steps[0], "unsubscribed");
    assert.ok(steps.includes("lock_released"));
    assert.ok(steps.includes("sim_stopped"));
    assert.ok(steps.includes("ws_closed"));
    assert.ok(steps.includes("pubsub_disconnected"));
    assert.ok(steps.includes("redis_disconnected"));
    assert.ok(steps.includes("db_disconnected"));
  });
});
