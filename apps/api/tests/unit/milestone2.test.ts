import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import WebSocket from "ws";
import { signAuthToken } from "../../src/middleware/auth";
import type { IBall } from "../../src/models/Ball";
import type { IMatch } from "../../src/models/Match";
import { metrics } from "../../src/services/metrics.service";
import type { MatchEventEnvelope } from "../../src/services/pubsub.service";
import {
  calculateRunRate,
  computeDeliveryOutcome,
  createEmptyScore,
  flattenBallEvent,
  formatOversDisplay,
  isLegalDelivery,
} from "../../src/services/scoring.service";
import {
  BallEngine,
  DemoSimulator,
  type BallEnginePublisher,
  type BallEngineStore,
  type LeaseStore,
  type PauseStore,
} from "../../src/services/simulator";
import { MatchWsHub, type WsHubStore } from "../../src/ws/hub";

const TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  PORT: "4098",
  INSTANCE_ID: "api-test-m2",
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
  SIMULATOR_ENABLED: "false",
  SIMULATOR_INTERVAL_MS: "3000",
  SIMULATOR_LOCK_TTL_MS: "5000",
  SIMULATOR_OVERS_PER_INNINGS: "1",
  WS_HEARTBEAT_INTERVAL_MS: "30000",
  WS_MAX_BUFFER_SIZE: "50",
};

const noopOverScorer = {
  async scoreCompletedOver() {
    return { scoredCount: 0, overRuns: 0, actualBucket: "0-5" as const };
  },
};

const noopCommentary = {
  enqueue() {
    return true;
  },
  async drain() {
    return;
  },
  clear() {
    return;
  },
};

const noopInningsSummary = {
  async handle() {
    return;
  },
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

class InMemoryEngineStore implements BallEngineStore {
  matches = new Map<string, IMatch>();
  balls: IBall[] = [];
  eventsLog: string[] = [];

  constructor(initialMatch: IMatch) {
    this.matches.set(initialMatch.matchId, structuredClone(initialMatch));
  }

  async incrementLastSeq(matchId: string): Promise<IMatch | null> {
    const match = this.matches.get(matchId);
    if (!match) return null;
    match.lastSeq += 1;
    this.eventsLog.push(`seq:${match.lastSeq}`);
    return structuredClone(match);
  }

  async createBall(ball: IBall): Promise<IBall> {
    const copy = structuredClone(ball);
    this.balls.push(copy);
    this.eventsLog.push(`ball_write:${ball.seq}`);
    return copy;
  }

  async updateMatch(matchId: string, update: Partial<IMatch>): Promise<IMatch | null> {
    const match = this.matches.get(matchId);
    if (!match) return null;
    Object.assign(match, structuredClone(update));
    this.eventsLog.push(`match_update:${match.lastSeq}`);
    return structuredClone(match);
  }
}

class RecordingPublisher implements BallEnginePublisher {
  published: Array<Omit<MatchEventEnvelope, "publishedAt">> = [];
  eventsLog?: string[];

  constructor(eventsLog?: string[]) {
    this.eventsLog = eventsLog;
  }

  async publish(envelope: Omit<MatchEventEnvelope, "publishedAt">): Promise<number> {
    this.published.push(structuredClone(envelope));
    this.eventsLog?.push(`publish:${envelope.type}:${envelope.seq}`);
    return 1;
  }
}

class InMemoryLeaseStore implements LeaseStore {
  owner: string | null = null;

  async acquire(_key: string, ownerId: string): Promise<boolean> {
    if (this.owner === null) {
      this.owner = ownerId;
      return true;
    }
    return false;
  }

  async renew(_key: string, ownerId: string): Promise<boolean> {
    return this.owner === ownerId;
  }

  async release(_key: string, ownerId: string): Promise<void> {
    if (this.owner === ownerId) {
      this.owner = null;
    }
  }
}

class InMemoryPauseStore implements PauseStore {
  paused = false;

  async isPaused(): Promise<boolean> {
    return this.paused;
  }

  async setPaused(_key: string, paused: boolean): Promise<void> {
    this.paused = paused;
  }
}

function collectMessages(ws: WebSocket, count: number, timeoutMs = 2000): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const received: unknown[] = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${count} messages (got ${received.length})`));
    }, timeoutMs);

    const onMessage = (raw: WebSocket.RawData) => {
      received.push(JSON.parse(raw.toString()));
      if (received.length >= count) {
        clearTimeout(timer);
        ws.off("message", onMessage);
        resolve(received);
      }
    };

    ws.on("message", onMessage);
  });
}

function waitForClose(ws: WebSocket, timeoutMs = 2000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for WS close")), timeoutMs);
    ws.once("close", (code, reason) => {
      clearTimeout(timer);
      resolve({ code, reason: reason.toString() });
    });
  });
}

function makeBall(seq: number, cycleId: number, matchId = "demo"): IBall {
  return {
    matchId,
    cycleId,
    seq,
    innings: 1,
    over: Math.floor((seq - 1) / 6) + 1,
    ballInOver: ((seq - 1) % 6) + 1,
    batter: "R. Sharma",
    bowler: "M. Starc",
    runsOffBat: 1,
    extras: { type: "none", runs: 0 },
    totalRuns: 1,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    scoreSnapshot: {
      runs: seq,
      wickets: 0,
      legalBalls: seq,
      oversDisplay: formatOversDisplay(seq),
      runRate: calculateRunRate(seq, seq),
    },
    commentary: null,
    timestamp: new Date("2026-12-25T03:00:00.000Z"),
  };
}

describe("Milestone 2 — cricket math & flat WS payloads", () => {
  it("handles legal vs illegal deliveries, overs display, and run rate", () => {
    assert.equal(isLegalDelivery("none"), true);
    assert.equal(isLegalDelivery("bye"), true);
    assert.equal(isLegalDelivery("legbye"), true);
    assert.equal(isLegalDelivery("wide"), false);
    assert.equal(isLegalDelivery("noball"), false);

    assert.equal(formatOversDisplay(0), "0.0");
    assert.equal(formatOversDisplay(1), "0.1");
    assert.equal(formatOversDisplay(6), "1.0");
    assert.equal(formatOversDisplay(14), "2.2");
    assert.equal(formatOversDisplay(120), "20.0");

    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(28, 14), 12);
    assert.equal(calculateRunRate(10, 3), 20);
  });

  it("computes wide, noball, wicket, and over-completion outcomes accurately", () => {
    const start = createEmptyScore();

    const wide = computeDeliveryOutcome(start, {
      runsOffBat: 0,
      extras: { type: "wide", runs: 1 },
      isWicket: false,
      wicketType: null,
    });
    assert.equal(wide.isLegal, false);
    assert.equal(wide.over, 1);
    assert.equal(wide.ballInOver, null);
    assert.equal(wide.totalRuns, 1);
    assert.equal(wide.scoreSnapshot.legalBalls, 0);
    assert.equal(wide.scoreSnapshot.oversDisplay, "0.0");
    assert.equal(wide.scoreSnapshot.runs, 1);
    assert.equal(wide.overCompleted, false);

    const noball = computeDeliveryOutcome(wide.scoreSnapshot, {
      runsOffBat: 4,
      extras: { type: "noball", runs: 1 },
      isWicket: false,
      wicketType: null,
    });
    assert.equal(noball.isLegal, false);
    assert.equal(noball.ballInOver, null);
    assert.equal(noball.totalRuns, 5);
    assert.equal(noball.scoreSnapshot.legalBalls, 0);
    assert.equal(noball.scoreSnapshot.runs, 6);

    const sixthBall = computeDeliveryOutcome(
      { runs: 20, wickets: 1, legalBalls: 5, oversDisplay: "0.5", runRate: 24 },
      {
        runsOffBat: 0,
        extras: { type: "none", runs: 0 },
        isWicket: true,
        wicketType: "bowled",
      },
    );
    assert.equal(sixthBall.isLegal, true);
    assert.equal(sixthBall.over, 1);
    assert.equal(sixthBall.ballInOver, 6);
    assert.equal(sixthBall.overCompleted, true);
    assert.equal(sixthBall.scoreSnapshot.wickets, 2);
    assert.equal(sixthBall.scoreSnapshot.oversDisplay, "1.0");
  });

  it("flattens ball events with top-level type, seq, and matchId", () => {
    const flat = flattenBallEvent("demo", 42, {
      type: "wrong",
      seq: 999,
      matchId: "wrong",
      runsOffBat: 4,
      totalRuns: 4,
    });
    assert.equal(flat.type, "ball");
    assert.equal(flat.seq, 42);
    assert.equal(flat.matchId, "demo");
    assert.equal(flat.runsOffBat, 4);
    assert.equal("payload" in flat, false);
  });
});

describe("Milestone 2 — BallEngine & DemoSimulator lease", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
  });

  it("writes to DB before publishing, transitions innings, and increments cycleId without resetting lastSeq", async () => {
    const store = new InMemoryEngineStore(makeMatch());
    const publisher = new RecordingPublisher(store.eventsLog);
    const engine = new BallEngine({
      store,
      publisher,
      overScorer: noopOverScorer,
      commentaryScheduler: noopCommentary,
      inningsSummaryHandler: noopInningsSummary,
      oversPerInnings: 1,
    });

    // 6 legal deliveries of 2 runs -> innings 1 ends with 12/0, target 13.
    for (let i = 0; i < 6; i += 1) {
      await engine.advanceBall("demo", {
        runsOffBat: 2,
        extras: { type: "none", runs: 0 },
        isWicket: false,
        wicketType: null,
      });
    }

    const midMatch = store.matches.get("demo")!;
    assert.equal(midMatch.lastSeq, 6);
    assert.equal(midMatch.innings, 2);
    assert.equal(midMatch.battingTeam, "AUS");
    assert.equal(midMatch.bowlingTeam, "IND");
    assert.equal(midMatch.target, 13);
    assert.deepEqual(midMatch.score, createEmptyScore());

    // Verify DB write precedes Redis publish on every ball.
    const firstWriteIdx = store.eventsLog.indexOf("ball_write:1");
    const firstPublishIdx = store.eventsLog.indexOf("publish:ball:1");
    assert.ok(firstWriteIdx >= 0 && firstPublishIdx > firstWriteIdx);

    // Chase target in innings 2 across 3 balls: 6 + 6 + 4 = 16 >= 13.
    await engine.advanceBall("demo", {
      runsOffBat: 6,
      extras: { type: "none", runs: 0 },
      isWicket: false,
      wicketType: null,
    });
    await engine.advanceBall("demo", {
      runsOffBat: 6,
      extras: { type: "none", runs: 0 },
      isWicket: false,
      wicketType: null,
    });
    const finalResult = await engine.advanceBall("demo", {
      runsOffBat: 4,
      extras: { type: "none", runs: 0 },
      isWicket: false,
      wicketType: null,
    });

    assert.equal(finalResult.inningsEnded, true);
    assert.equal(finalResult.cycleReset, true);
    assert.equal(finalResult.match.currentCycleId, 2);
    assert.equal(finalResult.match.lastSeq, 9);
    assert.equal(finalResult.match.innings, 1);
    assert.equal(finalResult.match.target, null);
    assert.deepEqual(finalResult.match.score, createEmptyScore());

    // Global seq remains strictly increasing in cycle 2.
    const nextCycleBall = await engine.advanceBall("demo", {
      runsOffBat: 1,
      extras: { type: "none", runs: 0 },
      isWicket: false,
      wicketType: null,
    });
    assert.equal(nextCycleBall.ball.seq, 10);
    assert.equal(nextCycleBall.ball.cycleId, 2);

    const resetEvents = publisher.published.filter((e) => e.type === "cycle_reset");
    assert.equal(resetEvents.length, 1);
    assert.equal(resetEvents[0]?.seq, 9);
  });

  it("serializes concurrent advanceBall calls without colliding seq numbers", async () => {
    const store = new InMemoryEngineStore(makeMatch());
    const publisher = new RecordingPublisher();
    const engine = new BallEngine({
      store,
      publisher,
      overScorer: noopOverScorer,
      commentaryScheduler: noopCommentary,
      inningsSummaryHandler: noopInningsSummary,
      oversPerInnings: 20,
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        engine.advanceBall("demo", {
          runsOffBat: 1,
          extras: { type: "none", runs: 0 },
          isWicket: false,
          wicketType: null,
        }),
      ),
    );

    assert.deepEqual(
      results.map((r) => r.ball.seq),
      [1, 2, 3, 4, 5],
    );
    assert.equal(store.matches.get("demo")?.score.runs, 5);
  });

  it("enforces single-leader lock between two concurrent DemoSimulator instances", async () => {
    const store = new InMemoryEngineStore(makeMatch());
    const publisher = new RecordingPublisher();
    const engine = new BallEngine({
      store,
      publisher,
      overScorer: noopOverScorer,
      commentaryScheduler: noopCommentary,
      inningsSummaryHandler: noopInningsSummary,
      oversPerInnings: 20,
    });
    const lease = new InMemoryLeaseStore();
    const pauseStore = new InMemoryPauseStore();

    const sim1 = new DemoSimulator({
      ballEngine: engine,
      leaseStore: lease,
      pauseStore,
      instanceId: "api-1",
      intervalMs: 60_000,
    });
    const sim2 = new DemoSimulator({
      ballEngine: engine,
      leaseStore: lease,
      pauseStore,
      instanceId: "api-2",
      intervalMs: 60_000,
    });

    (sim1 as unknown as { running: boolean }).running = true;
    (sim2 as unknown as { running: boolean }).running = true;

    const tick1a = await sim1.tick();
    const tick2a = await sim2.tick();
    assert.equal(tick1a, true);
    assert.equal(tick2a, false);
    assert.equal(sim1.isLeader(), true);
    assert.equal(sim2.isLeader(), false);
    assert.equal(store.balls.length, 1);

    // Leader renews and keeps ticking.
    const tick1b = await sim1.tick();
    assert.equal(tick1b, true);
    assert.equal(store.balls.length, 2);

    // Cluster pause on leader releases lock and prevents standby from taking over.
    await sim1.pauseCluster();
    assert.equal(sim1.isLeader(), false);
    assert.equal(await sim2.tick(), false);
    assert.equal(sim2.isLeader(), false);
    assert.equal(store.balls.length, 2);

    // Resume on standby clears cluster pause and resumes advancing immediately.
    assert.equal(await sim2.resumeCluster(), true);
    assert.equal(sim2.isLeader(), true);
    assert.equal(store.balls.length, 3);

    // Subsequent tick renews and advances normally.
    assert.equal(await sim2.tick(), true);
    assert.equal(store.balls.length, 4);

    // Graceful stop() does NOT set cluster pause, so leader failover still works.
    await sim2.stop();
    assert.equal(await pauseStore.isPaused(), false);
    assert.equal(await sim1.tick(), true);
    assert.equal(sim1.isLeader(), true);
    assert.equal(store.balls.length, 5);

    await sim1.stop();
  });
});

describe("Milestone 2 — MatchWsHub replay, buffering & heartbeat", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
  });

  it("rejects invalid handshakes and missing matches with close code 1008", async () => {
    const store: WsHubStore = {
      async findMatch() {
        return null;
      },
      async findBallsSince() {
        return [];
      },
      async findLastBallsForCycle() {
        return [];
      },
    };

    const server = http.createServer();
    const hub = new MatchWsHub({ store, heartbeatIntervalMs: 60_000 });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const wsNoMatchId = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      assert.equal((await waitForClose(wsNoMatchId)).code, 1008);

      const wsBadSince = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=-5`);
      assert.equal((await waitForClose(wsBadSince)).code, 1008);

      const wsMissingMatch = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=unknown`);
      assert.equal((await waitForClose(wsMissingMatch)).code, 1008);
    } finally {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("sends snapshot + last 20 balls of current cycle when since is omitted", async () => {
    const allBalls = [
      ...Array.from({ length: 5 }, (_, idx) => makeBall(idx + 1, 1)),
      ...Array.from({ length: 25 }, (_, idx) => makeBall(idx + 6, 2)),
    ];

    const store: WsHubStore = {
      async findMatch(matchId) {
        return matchId === "demo" ? makeMatch({ currentCycleId: 2, lastSeq: 30 }) : null;
      },
      async findBallsSince(_matchId, since) {
        return allBalls.filter((b) => b.seq > since);
      },
      async findLastBallsForCycle(_matchId, cycleId, limit) {
        return allBalls.filter((b) => b.cycleId === cycleId).slice(-limit);
      },
    };

    const server = http.createServer();
    const hub = new MatchWsHub({ store, heartbeatIntervalMs: 60_000 });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
      const messages = (await collectMessages(ws, 21)) as Array<Record<string, unknown>>;

      assert.equal(messages[0]?.type, "snapshot");
      assert.equal((messages[0]?.match as { currentCycleId: number }).currentCycleId, 2);

      const balls = messages.slice(1);
      assert.equal(balls.length, 20);
      assert.equal(balls[0]?.type, "ball");
      assert.equal(balls[0]?.seq, 11);
      assert.equal(balls[19]?.seq, 30);
      assert.ok(balls.every((b) => b.cycleId === 2));

      ws.close();
      await waitForClose(ws);
    } finally {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("replays seq > since, buffers & deduplicates live events, and preserves cycle_reset at lastSeq", async () => {
    const balls = [makeBall(1, 1), makeBall(2, 1), makeBall(3, 1)];
    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });

    const store: WsHubStore = {
      async findMatch(matchId) {
        return matchId === "demo" ? makeMatch({ lastSeq: 3 }) : null;
      },
      async findBallsSince(_matchId, since) {
        await replayGate;
        return balls.filter((b) => b.seq > since);
      },
      async findLastBallsForCycle() {
        return [];
      },
    };

    const server = http.createServer();
    const hub = new MatchWsHub({ store, heartbeatIntervalMs: 60_000 });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`);
      await new Promise<void>((resolve) => ws.once("open", resolve));
      // Allow async findMatch to reach findBallsSince so socket is in syncing phase.
      await new Promise((resolve) => setTimeout(resolve, 25));

      // Duplicate ball seq=3 (already in replay), fresh ball seq=4, and cycle_reset at seq=4.
      hub.broadcastEvent({
        type: "ball",
        matchId: "demo",
        seq: 3,
        payload: makeBall(3, 1) as unknown as Record<string, unknown>,
      });
      hub.broadcastEvent({
        type: "ball",
        matchId: "demo",
        seq: 4,
        payload: makeBall(4, 1) as unknown as Record<string, unknown>,
      });
      hub.broadcastEvent({
        type: "cycle_reset",
        matchId: "demo",
        seq: 4,
        payload: { cycleId: 2 },
      });

      const receivedPromise = collectMessages(ws, 4);
      releaseReplay();
      const messages = (await receivedPromise) as Array<Record<string, unknown>>;

      assert.deepEqual(
        messages.map((m) => ({ type: m.type, seq: m.seq })),
        [
          { type: "ball", seq: 2 },
          { type: "ball", seq: 3 },
          { type: "ball", seq: 4 },
          { type: "cycle_reset", seq: 4 },
        ],
      );

      // Verify close() sends code 1001 and resets metric.
      const closePromise = waitForClose(ws);
      await hub.close();
      const closeInfo = await closePromise;
      assert.equal(closeInfo.code, 1001);
      assert.equal(metrics.snapshot().ws.activeConnections, 0);
    } finally {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("sends no historical balls when since >= lastSeq and streams live directly", async () => {
    const store: WsHubStore = {
      async findMatch() {
        return makeMatch({ lastSeq: 10 });
      },
      async findBallsSince() {
        throw new Error("should not query historical balls when since >= lastSeq");
      },
      async findLastBallsForCycle() {
        return [];
      },
    };

    const server = http.createServer();
    const hub = new MatchWsHub({ store, heartbeatIntervalMs: 60_000 });
    hub.attach(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=10`);
      await new Promise<void>((resolve) => ws.once("open", resolve));
      await new Promise((resolve) => setTimeout(resolve, 25));

      const msgPromise = collectMessages(ws, 1);
      hub.broadcastEvent({
        type: "ball",
        matchId: "demo",
        seq: 11,
        payload: makeBall(11, 1) as unknown as Record<string, unknown>,
      });

      const [msg] = (await msgPromise) as Array<Record<string, unknown>>;
      assert.equal(msg?.type, "ball");
      assert.equal(msg?.seq, 11);

      ws.close();
      await waitForClose(ws);
    } finally {
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("Milestone 2 — matches & simulate HTTP routes", () => {
  let server: http.Server;
  let baseUrl: string;
  let running = false;

  before(async () => {
    Object.assign(process.env, TEST_ENV);
    const { createApp } = await import("../../src/app");
    const store = new InMemoryEngineStore(makeMatch());
    const publisher = new RecordingPublisher();
    const ballEngine = new BallEngine({
      store,
      publisher,
      overScorer: noopOverScorer,
      commentaryScheduler: noopCommentary,
      inningsSummaryHandler: noopInningsSummary,
      oversPerInnings: 20,
    });

    const app = createApp({
      matches: {
        listMatches: async () => [...store.matches.values()],
        findMatch: async (matchId) => store.matches.get(matchId) ?? null,
        findBallsSince: async (matchId, since) =>
          store.balls.filter((b) => b.matchId === matchId && b.seq > since).sort((a, b) => a.seq - b.seq),
      },
      simulate: {
        ballEngine,
        demoSimulator: {
          resumeCluster: async () => {
            if (running) return false;
            running = true;
            return true;
          },
          pauseCluster: async () => {
            running = false;
          },
          isRunning: () => running,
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

  it("serves GET /api/matches, GET /api/matches/:id/balls, and RBAC-protected POST /api/matches/:id/simulate", async () => {
    const fanToken = signAuthToken({ id: "fan-1", email: "fan@example.com", name: "Fan", role: "fan" });
    const adminToken = signAuthToken({ id: "adm-1", email: "admin@krikbuzz.local", name: "Admin", role: "admin" });

    // Public list matches
    const listRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { matches: Array<{ matchId: string }> };
    assert.equal(listBody.matches[0]?.matchId, "demo");

    // 401 unauthenticated simulate
    const unauthRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: "POST" });
    assert.equal(unauthRes.status, 401);

    // 403 fan simulate
    const fanRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanRes.status, 403);

    // 200 admin simulate next (x2)
    const sim1 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "next" }),
    });
    assert.equal(sim1.status, 200);
    const sim1Body = (await sim1.json()) as { ball: { seq: number } };
    assert.equal(sim1Body.ball.seq, 1);

    const sim2 = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "next" }),
    });
    assert.equal(sim2.status, 200);
    assert.equal(((await sim2.json()) as { ball: { seq: number } }).ball.seq, 2);

    // GET /api/matches/demo/balls?since=1 returns only seq=2
    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=1`);
    assert.equal(ballsRes.status, 200);
    const ballsBody = (await ballsRes.json()) as { balls: Array<{ seq: number }> };
    assert.deepEqual(
      ballsBody.balls.map((b) => b.seq),
      [2],
    );

    // Invalid since -> 400; missing match -> 404
    assert.equal((await fetch(`${baseUrl}/api/matches/demo/balls?since=-1`)).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/matches/nope/balls`)).status, 404);

    // Start & stop simulator on demo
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

    const stopRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "stop" }),
    });
    assert.equal(stopRes.status, 200);
    assert.deepEqual(await stopRes.json(), {
      action: "stop",
      running: false,
      paused: true,
    });

    // Start/stop unsupported on non-demo match -> 400
    const badStartRes = await fetch(`${baseUrl}/api/matches/other/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start" }),
    });
    assert.equal(badStartRes.status, 400);
  });
});
