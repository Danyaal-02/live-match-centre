import crypto from "node:crypto";
import { getEnv } from "../config/env";
import { getRedisClient } from "../config/redis";

const SLIDING_WINDOW_SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowStart = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local windowMs = tonumber(ARGV[4])
local member = ARGV[5]

redis.call("ZREMRANGEBYSCORE", key, "-inf", windowStart)
local count = redis.call("ZCARD", key)
if count >= limit then
  local oldest = redis.call("ZRANGE", key, 0, 0, "WITHSCORES")
  local retryAfterMs = windowMs
  if oldest[2] then
    retryAfterMs = math.max(1, (tonumber(oldest[2]) + windowMs) - now)
  end
  redis.call("PEXPIRE", key, windowMs)
  return {0, count, retryAfterMs}
end

redis.call("ZADD", key, now, member)
redis.call("PEXPIRE", key, windowMs)
return {1, count + 1, 0}
`;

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
    const member = `${now}:${crypto.randomUUID()}`;

    const raw = (await getRedisClient().eval(
      SLIDING_WINDOW_SCRIPT,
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
