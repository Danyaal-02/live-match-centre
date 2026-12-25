import {
  DEMO_MATCH_ID,
  DEMO_SIMULATOR_LOCK_KEY,
  DEMO_SIMULATOR_PAUSED_KEY,
} from "../../config/constants";
import { getEnv } from "../../config/env";
import { getLogger } from "../../config/logger";
import { randomId } from "../../utils/crypto";
import { BallEngine } from "./engine";
import { RedisLeaseStore, RedisPauseStore, type LeaseStore, type PauseStore } from "./lock";

export { DEMO_SIMULATOR_LOCK_KEY, DEMO_SIMULATOR_PAUSED_KEY };
export {
  BallEngine,
  MongooseBallEngineStore,
  RedisEventPublisher,
  generateRandomDelivery,
  type AdvanceBallResult,
  type BallEngineOptions,
  type BallEnginePublisher,
  type BallEngineStore,
} from "./engine";
export {
  RedisLeaseStore,
  RedisPauseStore,
  type LeaseStore,
  type PauseStore,
} from "./lock";
export { TEAM_LINEUPS, getLineup, type TeamLineup } from "./rosters";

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
    this.matchId = options.matchId ?? DEMO_MATCH_ID;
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
    const correlationId = randomId();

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
