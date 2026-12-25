import { CHAT_SLIDING_WINDOW_SCRIPT } from "../config/constants";
import { getEnv } from "../config/env";
import { getRedisClient } from "../config/redis";
import { randomId } from "../utils/crypto";

export function chatRateLimitKey(matchId: string, userId: string): string {
  return `rl:chat:${matchId}:${userId}`;
}

export interface ChatRateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  windowMs: number;
  retryAfterMs?: number;
}

export interface ChatRateLimiter {
  check(matchId: string, userId: string): Promise<ChatRateLimitResult>;
}

export class RedisChatRateLimiter implements ChatRateLimiter {
  private readonly limit: number;
  private readonly windowMs: number;

  constructor(options?: { limit?: number; windowMs?: number }) {
    const env = getEnv();
    this.limit = options?.limit ?? env.CHAT_RATE_LIMIT_MAX;
    this.windowMs = options?.windowMs ?? env.CHAT_RATE_LIMIT_WINDOW_MS;
  }

  async check(matchId: string, userId: string): Promise<ChatRateLimitResult> {
    const key = chatRateLimitKey(matchId, userId);
    const now = Date.now();
    const windowStart = now - this.windowMs;
    const member = `${now}:${randomId()}`;

    const raw = (await getRedisClient().eval(
      CHAT_SLIDING_WINDOW_SCRIPT,
      1,
      key,
      String(now),
      String(windowStart),
      String(this.limit),
      String(this.windowMs),
      member,
    )) as [number, number, number?];

    const allowed = Number(raw[0]) === 1;
    const count = Number(raw[1]);
    const retryAfterMs = Number(raw[2] ?? 0);
    return {
      allowed,
      count,
      limit: this.limit,
      windowMs: this.windowMs,
      ...(allowed ? {} : { retryAfterMs: retryAfterMs > 0 ? retryAfterMs : this.windowMs }),
    };
  }
}
