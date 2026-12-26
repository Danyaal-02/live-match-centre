import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { AppError } from "../../src/middleware/errorHandler";
import type { IBall } from "../../src/models/Ball";
import type { IMatch, InningsNumber } from "../../src/models/Match";
import {
  answerMatchQuestion,
  BoundedAsyncQueue,
  buildFallbackCommentary,
  CircuitBreaker,
  CommentaryQueue,
  generateBallCommentary,
  generateInningsSummary,
  InningsSummaryService,
  INSUFFICIENT_DATA_ANSWER,
} from "../../src/services/ai";
import { metrics } from "../../src/services/metrics.service";
import type { MatchEventEnvelope } from "../../src/services/pubsub.service";
import { createEmptyScore, serializeBall, serializeMatch } from "../../src/services/scoring.service";
import { BallEngine, type BallEngineStore } from "../../src/services/simulator";
import {
  MatchStatsService,
  type InningsSummaryContext,
  type MatchStatsContext,
  type StatsStore,
} from "../../src/services/stats.service";

const TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  PORT: "4096",
  INSTANCE_ID: "api-test-m4",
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
    lastSeq: 12,
    innings: 1,
    battingTeam: "IND",
    bowlingTeam: "AUS",
    target: null,
    score: { runs: 24, wickets: 1, legalBalls: 12, oversDisplay: "2.0", runRate: 12 },
    inningsSummaries: [],
    ...overrides,
  };
}

function makeStatsContext(): MatchStatsContext {
  return {
    match: serializeMatch(makeMatch()),
    cycleId: 1,
    topBatters: [
      { batter: "R. Sharma", runs: 16, balls: 7, fours: 2, sixes: 1, strikeRate: 228.57 },
      { batter: "Y. Jaiswal", runs: 8, balls: 5, fours: 1, sixes: 0, strikeRate: 160 },
    ],
    topBowlers: [
      { bowler: "M. Starc", wickets: 1, runsConceded: 10, legalBalls: 6, oversDisplay: "1.0", economy: 10 },
      { bowler: "P. Cummins", wickets: 0, runsConceded: 14, legalBalls: 6, oversDisplay: "1.0", economy: 14 },
    ],
    phaseBreakdown: [
      { phase: "powerplay", runs: 24, wickets: 1, legalBalls: 12, oversDisplay: "2.0" },
      { phase: "middle", runs: 0, wickets: 0, legalBalls: 0, oversDisplay: "0.0" },
      { phase: "death", runs: 0, wickets: 0, legalBalls: 0, oversDisplay: "0.0" },
    ],
    lastSixBalls: [
      {
        seq: 12,
        innings: 1,
        over: 2,
        ballInOver: 6,
        batter: "R. Sharma",
        bowler: "P. Cummins",
        runsOffBat: 4,
        extras: { type: "none", runs: 0 },
        totalRuns: 4,
        isWicket: false,
        wicketType: null,
        scoreRuns: 24,
        scoreWickets: 1,
        oversDisplay: "2.0",
      },
    ],
    fallOfWickets: [
      {
        wicketNumber: 1,
        innings: 1,
        over: 1,
        ballInOver: 5,
        batter: "Y. Jaiswal",
        bowler: "M. Starc",
        wicketType: "caught",
        scoreRuns: 10,
      },
    ],
  };
}

function makeInningsContext(): InningsSummaryContext {
  const base = makeStatsContext();
  return {
    matchId: "demo",
    title: base.match.title,
    cycleId: 1,
    innings: 1,
    battingTeam: "IND",
    bowlingTeam: "AUS",
    totalRuns: 24,
    wickets: 1,
    legalBalls: 12,
    oversDisplay: "2.0",
    runRate: 12,
    topBatters: base.topBatters,
    topBowlers: base.topBowlers,
    phaseBreakdown: base.phaseBreakdown,
    fallOfWickets: base.fallOfWickets,
  };
}

describe("Milestone 4 — CircuitBreaker & BoundedAsyncQueue", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
    metrics.reset();
  });

  it("opens after consecutive failures, enters half_open after cooldown, and recovers on success", () => {
    let now = 1_000;
    const breaker = new CircuitBreaker(2, 5_000, () => now);

    assert.equal(breaker.getState(), "closed");
    assert.equal(breaker.canExecute(), true);

    breaker.recordFailure();
    assert.equal(breaker.getState(), "closed");

    breaker.recordFailure();
    assert.equal(breaker.getState(), "open");
    assert.equal(breaker.canExecute(), false);

    now += 5_001;
    assert.equal(breaker.getState(), "half_open");
    assert.equal(breaker.canExecute(), true);

    breaker.recordSuccess();
    assert.equal(breaker.getState(), "closed");
  });

  it("bounds pending jobs and drops overflow cleanly while incrementing aiFallbacks", async () => {
    const beforeFallbacks = metrics.snapshot().aiFallbacks;
    const queue = new BoundedAsyncQueue(2, 1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const completed: number[] = [];

    assert.equal(queue.enqueue(async () => { await gate; completed.push(1); }), true);
    assert.equal(queue.enqueue(async () => { completed.push(2); }), true);
    assert.equal(queue.enqueue(async () => { completed.push(3); }), true);
    assert.equal(queue.enqueue(async () => { completed.push(4); }), false);

    assert.equal(queue.getDroppedCount(), 1);
    assert.equal(metrics.snapshot().aiFallbacks, beforeFallbacks + 1);

    release();
    await queue.drain();
    assert.deepEqual(completed, [1, 2, 3]);
  });

  it("handles a 60-ball burst above queue capacity (50) without blocking ball fan-out", async () => {
    const beforeFallbacks = metrics.snapshot().aiFallbacks;
    const publishedBalls: number[] = [];
    const publishedCommentary: number[] = [];
    let releaseSlow!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });

    const commentaryQueue = new CommentaryQueue({
      maxSize: 50,
      concurrency: 2,
      generate: async (ball) => {
        await slowGate;
        return { text: `Comm ${ball.seq}`, source: "fallback" };
      },
      updateBallCommentary: async () => undefined,
      publish: async (env) => {
        if (env.type === "commentary") publishedCommentary.push(env.seq);
        return 1;
      },
    });

    const match = makeMatch({ score: createEmptyScore(), lastSeq: 0 });
    const engine = new BallEngine({
      store: {
        async incrementLastSeq() {
          match.lastSeq += 1;
          return structuredClone(match);
        },
        async createBall(ball) {
          return structuredClone(ball);
        },
        async updateMatch(_matchId, update) {
          Object.assign(match, structuredClone(update));
          return structuredClone(match);
        },
      },
      publisher: {
        async publish(env) {
          if (env.type === "ball") publishedBalls.push(env.seq);
          return 1;
        },
      },
      overScorer: {
        async scoreCompletedOver() {
          return { scoredCount: 0, overRuns: 0, actualBucket: "0-5" as const };
        },
      },
      commentaryScheduler: commentaryQueue,
      inningsSummaryHandler: { async handle() { return; } },
      oversPerInnings: 20,
    });

    // Burst 60 balls concurrently while commentary workers are blocked.
    await Promise.all(
      Array.from({ length: 60 }, () =>
        engine.advanceBall("demo", {
          runsOffBat: 1,
          extras: { type: "none", runs: 0 },
          isWicket: false,
          wicketType: null,
        }),
      ),
    );

    assert.equal(publishedBalls.length, 60);
    assert.equal(publishedBalls[0], 1);
    assert.equal(publishedBalls[59], 60);
    // 2 active + 50 pending + 8 dropped = 60
    assert.equal(commentaryQueue.getPendingCount(), 50);
    assert.equal(commentaryQueue.getDroppedCount(), 8);
    assert.equal(metrics.snapshot().aiFallbacks - beforeFallbacks, 8);

    releaseSlow();
    await commentaryQueue.drain();
    assert.equal(publishedCommentary.length, 52);
  });
});

describe("Milestone 4 — provider fallback chain, commentary, Ask Q&A & innings summary", () => {
  before(() => {
    Object.assign(process.env, TEST_ENV);
    metrics.reset();
  });

  it("falls back Gemini -> Groq -> deterministic commentary and honors open circuit breaker", async () => {
    const ball = serializeBall({
      matchId: "demo",
      cycleId: 1,
      seq: 5,
      innings: 1,
      over: 1,
      ballInOver: 5,
      batter: "R. Sharma",
      bowler: "M. Starc",
      runsOffBat: 6,
      extras: { type: "none", runs: 0 },
      totalRuns: 6,
      isLegal: true,
      isWicket: false,
      wicketType: null,
      scoreSnapshot: { runs: 14, wickets: 0, legalBalls: 5, oversDisplay: "0.5", runRate: 16.8 },
      commentary: null,
      timestamp: new Date("2026-12-25T03:00:00.000Z"),
    });

    const breaker = new CircuitBreaker(2, 30_000);
    const groqHit = await generateBallCommentary(ball, {
      provider: "gemini",
      breaker,
      invokeProvider: async (provider) => {
        if (provider === "gemini") throw new Error("gemini down");
        return "Massive six over mid-wicket!";
      },
    });
    assert.equal(groqHit.source, "groq");
    assert.equal(groqHit.text, "Massive six over mid-wicket!");
    assert.equal(breaker.getState(), "closed");

    // Two consecutive total failures open the circuit breaker.
    for (let i = 0; i < 2; i += 1) {
      const fb = await generateBallCommentary(ball, {
        provider: "gemini",
        breaker,
        invokeProvider: async () => {
          throw new Error("provider outage");
        },
      });
      assert.equal(fb.source, "fallback");
      assert.equal(fb.text, buildFallbackCommentary(ball));
    }
    assert.equal(breaker.getState(), "open");

    // While open, invokeProvider is bypassed completely.
    let called = false;
    const bypassed = await generateBallCommentary(ball, {
      provider: "gemini",
      breaker,
      invokeProvider: async () => {
        called = true;
        return "should not be called";
      },
    });
    assert.equal(called, false);
    assert.equal(bypassed.source, "fallback");
  });

  it("answers match questions strictly from grounded JSON and refuses out-of-record questions", async () => {
    const context = makeStatsContext();

    const batterAns = await answerMatchQuestion("Who is the top batter?", context);
    assert.match(batterAns.answer, /R\. Sharma/);
    assert.match(batterAns.answer, /16/);

    const topScorerAns = await answerMatchQuestion("Who is the top scorer?", context);
    assert.match(topScorerAns.answer, /R\. Sharma/);
    assert.match(topScorerAns.answer, /16/);
    assert.match(topScorerAns.answer, /balls/);

    const bowlerAns = await answerMatchQuestion("Who is the top bowler?", context);
    assert.match(bowlerAns.answer, /M\. Starc/);

    const fowAns = await answerMatchQuestion("Show fall of wickets", context);
    assert.match(fowAns.answer, /Y\. Jaiswal/);

    const phaseAns = await answerMatchQuestion("How did they do in the powerplay phase?", context);
    assert.match(phaseAns.answer, /powerplay: 24\/1/);

    const lastSixAns = await answerMatchQuestion("What happened in the last 6 balls?", context);
    assert.match(lastSixAns.answer, /Last 1 ball/);

    const weatherRefusal = await answerMatchQuestion("What is the weather forecast tomorrow?", context);
    assert.equal(weatherRefusal.answer, INSUFFICIENT_DATA_ANSWER);

    const unknownRefusal = await answerMatchQuestion("Tell me a joke about bananas", context);
    assert.equal(unknownRefusal.answer, INSUFFICIENT_DATA_ANSWER);

    // Ensure LLM receives only { question, matchRecord } JSON context.
    let capturedPrompt = "";
    const llmAns = await answerMatchQuestion("What is the score?", context, {
      provider: "gemini",
      invokeProvider: async (_provider, _system, user) => {
        capturedPrompt = user;
        return "IND are 24/1 in 2.0 overs.";
      },
    });
    assert.equal(llmAns.source, "gemini");
    assert.equal(JSON.parse(capturedPrompt).matchRecord.topBatters[0].batter, "R. Sharma");
  });

  it("always produces exactly 3 highlights for innings summaries and persists/publishes them", async () => {
    const inningsCtx = makeInningsContext();
    const fallbackSummary = await generateInningsSummary(inningsCtx);
    assert.equal(fallbackSummary.highlights.length, 3);
    assert.match(fallbackSummary.highlights[0], /24\/1/);

    const parsedSummary = await generateInningsSummary(inningsCtx, {
      provider: "gemini",
      invokeProvider: async () => JSON.stringify(["H1.", "H2."]),
    });
    assert.equal(parsedSummary.highlights.length, 3);
    assert.equal(parsedSummary.highlights[0], "H1.");
    assert.equal(parsedSummary.highlights[1], "H2.");
    assert.equal(parsedSummary.highlights[2], fallbackSummary.highlights[2]);

    const saved: Array<{ matchId: string; highlights: string[] }> = [];
    const published: Array<Omit<MatchEventEnvelope, "publishedAt">> = [];
    const summarySvc = new InningsSummaryService({
      statsService: {
        async getInningsSummaryContext() {
          return inningsCtx;
        },
      },
      saveSummary: async (matchId, summary) => {
        saved.push({ matchId, highlights: summary.highlights });
      },
      publish: async (env) => {
        published.push(env);
        return 1;
      },
    });

    await summarySvc.handle({ matchId: "demo", cycleId: 1, innings: 1 as InningsNumber, seq: 12 });
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.highlights.length, 3);
    assert.equal(published[0]?.type, "innings_summary");
    assert.equal(published[0]?.seq, 12);
  });

  it("broadcasts raw ball immediately without awaiting slow commentary and runs CommentaryQueue + summary hook", async () => {
    const published: Array<Omit<MatchEventEnvelope, "publishedAt">> = [];
    const updatedCommentary: Array<{ seq: number; text: string }> = [];
    let commentaryFinished = false;
    let summaryTriggered = false;

    let releaseSlowLlm!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowLlm = resolve;
    });

    const commentaryQueue = new CommentaryQueue({
      generate: async (ball) => {
        await slowGate;
        commentaryFinished = true;
        return { text: `Commentary for seq ${ball.seq}`, source: "fallback" };
      },
      updateBallCommentary: async (_matchId, seq, text) => {
        updatedCommentary.push({ seq, text });
      },
      publish: async (env) => {
        published.push(env);
        return 1;
      },
    });

    const match = makeMatch({ score: createEmptyScore(), lastSeq: 0 });
    const store: BallEngineStore = {
      async incrementLastSeq() {
        match.lastSeq += 1;
        return structuredClone(match);
      },
      async createBall(ball: IBall) {
        return structuredClone(ball);
      },
      async updateMatch(_matchId, update) {
        Object.assign(match, structuredClone(update));
        return structuredClone(match);
      },
    };

    const engine = new BallEngine({
      store,
      publisher: {
        async publish(env) {
          published.push(env);
          return 1;
        },
      },
      overScorer: {
        async scoreCompletedOver() {
          return { scoredCount: 0, overRuns: 0, actualBucket: "0-5" as const };
        },
      },
      commentaryScheduler: commentaryQueue,
      inningsSummaryHandler: {
        async handle() {
          summaryTriggered = true;
        },
      },
      oversPerInnings: 1,
    });

    // Advance 6 balls to complete innings 1 while commentary LLM is still blocked.
    for (let i = 0; i < 6; i += 1) {
      await engine.advanceBall("demo", {
        runsOffBat: 2,
        extras: { type: "none", runs: 0 },
        isWicket: false,
        wicketType: null,
      });
    }

    // Balls MUST already be published even though commentary hasn't resolved yet.
    assert.equal(published.filter((e) => e.type === "ball").length, 6);
    assert.equal(commentaryFinished, false);
    assert.equal(summaryTriggered, true);

    releaseSlowLlm();
    await commentaryQueue.drain();
    assert.equal(commentaryFinished, true);
    assert.equal(updatedCommentary.length, 6);
    assert.equal(published.filter((e) => e.type === "commentary").length, 6);
  });

  it("assembles grounded match stats via MatchStatsService", async () => {
    const context = makeStatsContext();
    const fakeStore: StatsStore = {
      async findMatch(matchId) {
        return matchId === "demo" ? makeMatch() : null;
      },
      async getTopBatters() {
        return context.topBatters;
      },
      async getTopBowlers() {
        return context.topBowlers;
      },
      async getPhaseBreakdown() {
        return context.phaseBreakdown;
      },
      async getLastSixBalls() {
        return context.lastSixBalls;
      },
      async getFallOfWickets() {
        return context.fallOfWickets;
      },
      async getInningsTotals() {
        return { runs: 24, wickets: 1, legalBalls: 12 };
      },
    };
    const svc = new MatchStatsService(fakeStore);
    const result = await svc.getMatchStatsContext("demo");
    assert.equal(result.cycleId, 1);
    assert.equal(result.topBatters[0]?.batter, "R. Sharma");
    await assert.rejects(
      () => svc.getMatchStatsContext("missing"),
      (err: unknown) => err instanceof AppError && err.statusCode === 404,
    );
  });

  it("sets reasoning headroom for Groq gpt-oss models and falls back cleanly on empty Groq output", async () => {
    const beforeFallbacks = metrics.snapshot().aiFallbacks;
    const origFetch = globalThis.fetch;
    let capturedBody: Record<string, unknown> | null = null;

    globalThis.fetch = async (_url, init) => {
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return new Response(JSON.stringify({ choices: [{ message: { content: "" } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    try {
      const summary = await generateInningsSummary(makeInningsContext(), {
        provider: "groq",
        groqApiKey: "test-groq-key-not-real",
        breaker: new CircuitBreaker(3, 30_000),
      });

      assert.equal(summary.source, "fallback");
      assert.equal(summary.highlights.length, 3);
      assert.equal(metrics.snapshot().aiFallbacks, beforeFallbacks + 1);
      assert.ok(capturedBody);
      assert.equal((capturedBody as Record<string, unknown>).reasoning_effort, "low");
      assert.ok(Number((capturedBody as Record<string, unknown>).max_tokens) >= 512);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe("Milestone 4 — POST /api/matches/:id/ask HTTP route", () => {
  let server: http.Server;
  let baseUrl: string;

  before(async () => {
    Object.assign(process.env, TEST_ENV);
    const { createApp } = await import("../../src/app");
    const app = createApp({
      ask: {
        getStatsContext: async (matchId) => {
          if (matchId !== "demo") {
            throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
          }
          return makeStatsContext();
        },
        answer: async (question, context) => answerMatchQuestion(question, context),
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

  it("answers grounded questions publicly, rejects invalid body (400), and returns 404 on unknown match", async () => {
    const okRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "Who is the top batter?" }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { answer: string };
    assert.match(okBody.answer, /R\. Sharma/);

    const refuseRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "What is the weather forecast?" }),
    });
    assert.equal(refuseRes.status, 200);
    assert.deepEqual(await refuseRes.json(), { answer: INSUFFICIENT_DATA_ANSWER });

    assert.equal(
      (
        await fetch(`${baseUrl}/api/matches/demo/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: "   " }),
        })
      ).status,
      400,
    );

    assert.equal(
      (
        await fetch(`${baseUrl}/api/matches/missing/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: "What is the score?" }),
        })
      ).status,
      404,
    );
  });
});
