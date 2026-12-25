export const DEMO_MATCH_ID = "demo";
export const MATCH_EVENTS_PATTERN = "match:*:events";
export const DEMO_SIMULATOR_LOCK_KEY = "lock:simulator:demo";
export const DEMO_SIMULATOR_PAUSED_KEY = "simulator:demo:paused";

export const REQUEST_ID_HEADER = "x-request-id";
export const CORRELATION_ID_HEADER = "x-correlation-id";

export const SHUTDOWN_TIMEOUT_MS = 10_000;
export const MAX_LATENCY_SAMPLES = 500;
export const DEFAULT_SNAPSHOT_BALL_LIMIT = 20;

export const WS_CLOSE_CODES = {
  GOING_AWAY: 1001,
  POLICY_VIOLATION: 1008,
  INTERNAL_ERROR: 1011,
  TRY_AGAIN_LATER: 1013,
} as const;

export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"] as const;

export const INSUFFICIENT_DATA_ANSWER =
  "I don't have enough data from the match record to answer that.";

export const RENEW_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

export const RELEASE_LOCK_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export const CHAT_SLIDING_WINDOW_SCRIPT = `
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
