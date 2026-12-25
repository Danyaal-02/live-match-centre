import crypto from "node:crypto";
import { getEnv } from "../config/env";
import { getLogger } from "../config/logger";
import { getRedisClient } from "../config/redis";
import { Ball, type ExtrasType, type IBall, type WicketType } from "../models/Ball";
import { Match, type IMatch, type InningsNumber } from "../models/Match";
import { AppError } from "../middleware/errorHandler";
import {
  CommentaryQueue,
  InningsSummaryService,
  type CommentaryScheduler,
  type InningsSummaryHandler,
} from "./ai";
import { PredictionService, type OverScorer } from "./predictions";
import { publishMatchEvent, type MatchEventEnvelope } from "./pubsub";
import {
  computeDeliveryOutcome,
  createEmptyScore,
  serializeBall,
  serializeMatch,
  type DeliveryInput,
  type SerializedBall,
  type SerializedMatch,
} from "./scoring";

export const DEMO_SIMULATOR_LOCK_KEY = "lock:simulator:demo";
export const DEMO_SIMULATOR_PAUSED_KEY = "simulator:demo:paused";

const RENEW_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

const TEAM_LINEUPS: Record<string, { batters: string[]; bowlers: string[] }> = {
  IND: {
    batters: [
      "R. Sharma",
      "Y. Jaiswal",
      "V. Kohli",
      "S. Yadav",
      "R. Pant",
      "H. Pandya",
      "R. Jadeja",
      "A. Patel",
      "J. Bumrah",
      "M. Siraj",
      "A. Singh",
    ],
    bowlers: ["J. Bumrah", "A. Singh", "H. Pandya", "M. Siraj", "A. Patel", "R. Jadeja"],
  },
  AUS: {
    batters: [
      "T. Head",
      "M. Marsh",
      "S. Smith",
      "G. Maxwell",
      "M. Stoinis",
      "J. Inglis",
      "T. David",
      "P. Cummins",
      "M. Starc",
      "A. Zampa",
      "J. Hazlewood",
    ],
    bowlers: ["M. Starc", "P. Cummins", "J. Hazlewood", "A. Zampa", "M. Stoinis", "G. Maxwell"],
  },
};

function getLineup(team: string): { batters: string[]; bowlers: string[] } {
  return (
    TEAM_LINEUPS[team] ?? {
      batters: Array.from({ length: 11 }, (_, idx) => `${team} Batter ${idx + 1}`),
      bowlers: Array.from({ length: 6 }, (_, idx) => `${team} Bowler ${idx + 1}`),
    }
  );
}

const WICKET_TYPES: readonly WicketType[] = ["bowled", "caught", "lbw", "run_out", "stumped"];

export function generateRandomDelivery(rng: () => number = Math.random): DeliveryInput {
  const roll = rng();

  if (roll < 0.06) {
    return {
      runsOffBat: 0,
      extras: { type: "wide", runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.09) {
    const batRuns = rng() < 0.5 ? 0 : rng() < 0.75 ? 1 : 4;
    return {
      runsOffBat: batRuns,
      extras: { type: "noball", runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.12) {
    const extraType: ExtrasType = rng() < 0.5 ? "bye" : "legbye";
    return {
      runsOffBat: 0,
      extras: { type: extraType, runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.18) {
    const wicketIdx = Math.min(WICKET_TYPES.length - 1, Math.floor(rng() * WICKET_TYPES.length));
    const wicketType = WICKET_TYPES[wicketIdx] ?? "caught";
    return {
      runsOffBat: 0,
      extras: { type: "none", runs: 0 },
      isWicket: true,
      wicketType,
    };
  }
  if (roll < 0.42) {
    return { runsOffBat: 0, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.72) {
    return { runsOffBat: 1, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.82) {
    return { runsOffBat: 2, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.84) {
    return { runsOffBat: 3, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.95) {
    return { runsOffBat: 4, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  return { runsOffBat: 6, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
}

export interface BallEngineStore {
  incrementLastSeq(matchId: string): Promise<IMatch | null>;
  createBall(ball: IBall): Promise<IBall>;
  updateMatch(matchId: string, update: Partial<IMatch>): Promise<IMatch | null>;
}

export interface BallEnginePublisher {
  publish(envelope: Omit<MatchEventEnvelope, "publishedAt">): Promise<number>;
}

export class MongooseBallEngineStore implements BallEngineStore {
  async incrementLastSeq(matchId: string): Promise<IMatch | null> {
    return Match.findOneAndUpdate(
      { matchId },
      { $inc: { lastSeq: 1 } },
      { new: true },
    ).lean<IMatch>();
  }

  async createBall(ball: IBall): Promise<IBall> {
    const created = await Ball.create(ball);
    return created.toObject();
  }

  async updateMatch(matchId: string, update: Partial<IMatch>): Promise<IMatch | null> {
    return Match.findOneAndUpdate({ matchId }, { $set: update }, { new: true }).lean<IMatch>();
  }
}

export class RedisEventPublisher implements BallEnginePublisher {
  async publish(envelope: Omit<MatchEventEnvelope, "publishedAt">): Promise<number> {
    return publishMatchEvent(envelope);
  }
}

export interface AdvanceBallResult {
  ball: SerializedBall;
  match: SerializedMatch;
  inningsEnded: boolean;
  cycleReset: boolean;
}

export interface BallEngineOptions {
  store?: BallEngineStore;
  publisher?: BallEnginePublisher;
  overScorer?: OverScorer;
  commentaryScheduler?: CommentaryScheduler;
  inningsSummaryHandler?: InningsSummaryHandler;
  oversPerInnings?: number;
  rng?: () => number;
}

export class BallEngine {
  private readonly store: BallEngineStore;
  private readonly publisher: BallEnginePublisher;
  private readonly overScorer: OverScorer;
  private readonly commentaryScheduler: CommentaryScheduler;
  private readonly inningsSummaryHandler: InningsSummaryHandler;
  private readonly oversPerInnings: number;
  private readonly rng: () => number;
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(options: BallEngineOptions = {}) {
    this.store = options.store ?? new MongooseBallEngineStore();
    this.publisher = options.publisher ?? new RedisEventPublisher();
    this.overScorer = options.overScorer ?? new PredictionService();
    this.commentaryScheduler = options.commentaryScheduler ?? new CommentaryQueue();
    this.inningsSummaryHandler = options.inningsSummaryHandler ?? new InningsSummaryService();
    this.oversPerInnings = options.oversPerInnings ?? getEnv().SIMULATOR_OVERS_PER_INNINGS;
    this.rng = options.rng ?? Math.random;
  }

  getCommentaryScheduler(): CommentaryScheduler {
    return this.commentaryScheduler;
  }

  async advanceBall(
    matchId: string,
    overrideDelivery?: DeliveryInput,
    correlationId?: string,
  ): Promise<AdvanceBallResult> {
    const previous = this.queues.get(matchId) ?? Promise.resolve();
    const task = previous.catch(() => undefined).then(() =>
      this.processNextBall(matchId, overrideDelivery, correlationId),
    );
    this.queues.set(matchId, task);

    try {
      return await task;
    } finally {
      if (this.queues.get(matchId) === task) {
        this.queues.delete(matchId);
      }
    }
  }

  private async processNextBall(
    matchId: string,
    overrideDelivery?: DeliveryInput,
    correlationId?: string,
  ): Promise<AdvanceBallResult> {
    const logger = getLogger();
    const tickId = correlationId ?? crypto.randomUUID();

    // Spec requirement: globally monotonic lastSeq per matchId via atomic $inc.
    const matchAfterSeq = await this.store.incrementLastSeq(matchId);
    if (!matchAfterSeq) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const seq = matchAfterSeq.lastSeq;
    const cycleId = matchAfterSeq.currentCycleId;
    const innings = matchAfterSeq.innings;
    const prevScore = matchAfterSeq.score;

    const delivery = overrideDelivery ?? generateRandomDelivery(this.rng);
    const outcome = computeDeliveryOutcome(prevScore, delivery);

    const battingLineup = getLineup(matchAfterSeq.battingTeam);
    const bowlingLineup = getLineup(matchAfterSeq.bowlingTeam);
    const batterIdx = Math.min(battingLineup.batters.length - 1, prevScore.wickets);
    const bowlerIdx = (outcome.over - 1) % bowlingLineup.bowlers.length;

    const ballDoc: IBall = {
      matchId,
      cycleId,
      seq,
      innings,
      over: outcome.over,
      ballInOver: outcome.ballInOver,
      batter: battingLineup.batters[batterIdx] ?? "Batter",
      bowler: bowlingLineup.bowlers[bowlerIdx] ?? "Bowler",
      runsOffBat: delivery.runsOffBat,
      extras: {
        type: delivery.extras.type,
        runs: delivery.extras.runs,
      },
      totalRuns: outcome.totalRuns,
      isLegal: outcome.isLegal,
      isWicket: delivery.isWicket,
      wicketType: delivery.isWicket ? delivery.wicketType : null,
      scoreSnapshot: outcome.scoreSnapshot,
      commentary: null,
      timestamp: new Date(),
    };

    // Multi-instance flow: write ball to MongoDB first, then publish to Redis.
    const persistedBall = await this.store.createBall(ballDoc);

    const maxLegalBalls = this.oversPerInnings * 6;
    const allOut = outcome.scoreSnapshot.wickets >= 10;
    const oversComplete = outcome.scoreSnapshot.legalBalls >= maxLegalBalls;
    const targetChased =
      innings === 2 &&
      matchAfterSeq.target !== null &&
      outcome.scoreSnapshot.runs >= matchAfterSeq.target;

    let inningsEnded = false;
    let cycleReset = false;
    let matchUpdate: Partial<IMatch>;

    if (innings === 1 && (allOut || oversComplete)) {
      inningsEnded = true;
      matchUpdate = {
        status: "live",
        innings: 2 as InningsNumber,
        battingTeam: matchAfterSeq.teams.b,
        bowlingTeam: matchAfterSeq.teams.a,
        target: outcome.scoreSnapshot.runs + 1,
        score: createEmptyScore(),
      };
    } else if (innings === 2 && (allOut || oversComplete || targetChased)) {
      inningsEnded = true;
      cycleReset = true;
      matchUpdate = {
        status: "live",
        currentCycleId: cycleId + 1,
        innings: 1 as InningsNumber,
        battingTeam: matchAfterSeq.teams.a,
        bowlingTeam: matchAfterSeq.teams.b,
        target: null,
        score: createEmptyScore(),
      };
    } else {
      matchUpdate = {
        status: "live",
        score: outcome.scoreSnapshot,
      };
    }

    const updatedMatch = (await this.store.updateMatch(matchId, matchUpdate)) ?? {
      ...matchAfterSeq,
      ...matchUpdate,
    };

    const serializedBall = serializeBall(persistedBall);
    const serializedMatch = serializeMatch(updatedMatch);

    await this.publisher.publish({
      type: "ball",
      matchId,
      seq,
      payload: serializedBall as unknown as Record<string, unknown>,
    });

    // Non-blocking async commentary generation via bounded queue.
    this.commentaryScheduler.enqueue(serializedBall);

    if (outcome.overCompleted) {
      try {
        await this.overScorer.scoreCompletedOver({
          matchId,
          cycleId,
          innings,
          over: outcome.over,
          seq,
        });
      } catch (err) {
        logger.error(
          { err, correlationId: tickId, matchId, cycleId, innings, over: outcome.over },
          "Failed to score predictions on completed over",
        );
      }
    }

    if (inningsEnded) {
      void this.inningsSummaryHandler
        .handle({ matchId, cycleId, innings, seq })
        .catch((err) => {
          logger.error(
            { err, correlationId: tickId, matchId, cycleId, innings },
            "Failed to generate innings summary",
          );
        });
    }

    if (cycleReset) {
      await this.publisher.publish({
        type: "cycle_reset",
        matchId,
        seq,
        payload: {
          cycleId: serializedMatch.currentCycleId,
          match: serializedMatch,
        },
      });
    }

    logger.debug(
      {
        correlationId: tickId,
        matchId,
        seq,
        cycleId,
        innings,
        over: outcome.over,
        ballInOver: outcome.ballInOver,
        totalRuns: outcome.totalRuns,
        isWicket: delivery.isWicket,
        inningsEnded,
        cycleReset,
      },
      "Ball processed and published",
    );

    return {
      ball: serializedBall,
      match: serializedMatch,
      inningsEnded,
      cycleReset,
    };
  }
}

export interface LeaseStore {
  acquire(key: string, ownerId: string, ttlMs: number): Promise<boolean>;
  renew(key: string, ownerId: string, ttlMs: number): Promise<boolean>;
  release(key: string, ownerId: string): Promise<void>;
}

export class RedisLeaseStore implements LeaseStore {
  async acquire(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const result = await getRedisClient().set(key, ownerId, "PX", ttlMs, "NX");
    return result === "OK";
  }

  async renew(key: string, ownerId: string, ttlMs: number): Promise<boolean> {
    const result = await getRedisClient().eval(RENEW_LOCK_SCRIPT, 1, key, ownerId, String(ttlMs));
    return Number(result) === 1;
  }

  async release(key: string, ownerId: string): Promise<void> {
    await getRedisClient().eval(RELEASE_LOCK_SCRIPT, 1, key, ownerId);
  }
}

export interface PauseStore {
  isPaused(key: string): Promise<boolean>;
  setPaused(key: string, paused: boolean): Promise<void>;
}

export class RedisPauseStore implements PauseStore {
  async isPaused(key: string): Promise<boolean> {
    return (await getRedisClient().get(key)) === "1";
  }

  async setPaused(key: string, paused: boolean): Promise<void> {
    if (paused) {
      await getRedisClient().set(key, "1");
    } else {
      await getRedisClient().del(key);
    }
  }
}

export interface DemoSimulatorOptions {
  ballEngine?: BallEngine;
  leaseStore?: LeaseStore;
  pauseStore?: PauseStore;
  instanceId?: string;
  lockKey?: string;
  pausedKey?: string;
  lockTtlMs?: number;
  intervalMs?: number;
  matchId?: string;
}

export class DemoSimulator {
  private readonly ballEngine: BallEngine;
  private readonly leaseStore: LeaseStore;
  private readonly pauseStore: PauseStore;
  private readonly instanceId: string;
  private readonly lockKey: string;
  private readonly pausedKey: string;
  private readonly lockTtlMs: number;
  private readonly intervalMs: number;
  private readonly matchId: string;

  private timer: NodeJS.Timeout | null = null;
  private tickInFlight = false;
  private hasLease = false;
  private running = false;

  constructor(options: DemoSimulatorOptions = {}) {
    const env = getEnv();
    this.ballEngine = options.ballEngine ?? new BallEngine();
    this.leaseStore = options.leaseStore ?? new RedisLeaseStore();
    this.pauseStore = options.pauseStore ?? new RedisPauseStore();
    this.instanceId = options.instanceId ?? env.INSTANCE_ID;
    this.lockKey = options.lockKey ?? DEMO_SIMULATOR_LOCK_KEY;
    this.pausedKey = options.pausedKey ?? DEMO_SIMULATOR_PAUSED_KEY;
    this.lockTtlMs = options.lockTtlMs ?? env.SIMULATOR_LOCK_TTL_MS;
    this.intervalMs = options.intervalMs ?? env.SIMULATOR_INTERVAL_MS;
    this.matchId = options.matchId ?? "demo";
  }

  getBallEngine(): BallEngine {
    return this.ballEngine;
  }

  isRunning(): boolean {
    return this.running;
  }

  isLeader(): boolean {
    return this.hasLease;
  }

  async isClusterPaused(): Promise<boolean> {
    return this.pauseStore.isPaused(this.pausedKey);
  }

  start(): boolean {
    if (this.running) {
      return false;
    }
    this.running = true;
    getLogger().info(
      {
        matchId: this.matchId,
        intervalMs: this.intervalMs,
        lockTtlMs: this.lockTtlMs,
      },
      "Demo simulator started",
    );

    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.intervalMs);
    this.timer.unref();
    return true;
  }

  async pauseCluster(): Promise<void> {
    await this.pauseStore.setPaused(this.pausedKey, true);
    if (this.hasLease) {
      this.hasLease = false;
      try {
        await this.leaseStore.release(this.lockKey, this.instanceId);
      } catch (err) {
        getLogger().warn({ err, lockKey: this.lockKey }, "Failed to release simulator lock");
      }
    }
    getLogger().info({ matchId: this.matchId }, "Demo simulator paused cluster-wide");
  }

  async resumeCluster(): Promise<boolean> {
    const wasPaused = await this.pauseStore.isPaused(this.pausedKey);
    await this.pauseStore.setPaused(this.pausedKey, false);
    const started = this.start();
    if (!started && wasPaused) {
      await this.tick();
    }
    getLogger().info({ matchId: this.matchId, wasPaused, started }, "Demo simulator resumed cluster-wide");
    return started || wasPaused;
  }

  async stop(): Promise<void> {
    if (!this.running && !this.timer) {
      return;
    }
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.hasLease) {
      this.hasLease = false;
      try {
        await this.leaseStore.release(this.lockKey, this.instanceId);
      } catch (err) {
        getLogger().warn({ err, lockKey: this.lockKey }, "Failed to release simulator lock");
      }
    }
    getLogger().info({ matchId: this.matchId }, "Demo simulator stopped");
  }

  async tick(): Promise<boolean> {
    if (!this.running || this.tickInFlight) {
      return false;
    }
    this.tickInFlight = true;
    const logger = getLogger();
    const correlationId = crypto.randomUUID();

    try {
      if (await this.pauseStore.isPaused(this.pausedKey)) {
        if (this.hasLease) {
          this.hasLease = false;
          await this.leaseStore.release(this.lockKey, this.instanceId);
          logger.info({ correlationId, matchId: this.matchId }, "Released leader lock due to cluster pause");
        }
        return false;
      }

      let leader = false;
      if (this.hasLease) {
        leader = await this.leaseStore.renew(this.lockKey, this.instanceId, this.lockTtlMs);
        if (!leader) {
          leader = await this.leaseStore.acquire(this.lockKey, this.instanceId, this.lockTtlMs);
        }
      } else {
        leader = await this.leaseStore.acquire(this.lockKey, this.instanceId, this.lockTtlMs);
      }

      if (leader !== this.hasLease) {
        logger.info(
          { correlationId, leader },
          leader ? "Acquired demo simulator leader lock" : "Lost demo simulator leader lock",
        );
      }
      this.hasLease = leader;

      if (!leader) {
        return false;
      }

      await this.ballEngine.advanceBall(this.matchId, undefined, correlationId);
      return true;
    } catch (err) {
      logger.error({ err, correlationId, matchId: this.matchId }, "Demo simulator tick failed");
      return false;
    } finally {
      this.tickInFlight = false;
    }
  }
}
