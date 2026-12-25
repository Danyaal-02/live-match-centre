import { RELEASE_LOCK_SCRIPT, RENEW_LOCK_SCRIPT } from "../../config/constants";
import { getRedisClient } from "../../config/redis";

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
