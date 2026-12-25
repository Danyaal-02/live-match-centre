import Redis from "ioredis";
import { getEnv } from "./env";
import { getLogger } from "./logger";

let redisClient: Redis | null = null;

export function getRedisClient(): Redis {
  if (!redisClient) {
    const env = getEnv();
    const logger = getLogger();

    redisClient = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      keepAlive: 30_000,
      retryStrategy(times) {
        return Math.min(times * 200, 2_000);
      },
    });

    redisClient.on("error", (err) => {
      logger.error({ err }, "Redis client error");
    });

    redisClient.on("ready", () => {
      logger.info("Redis client ready");
    });
  }
  return redisClient;
}

export async function connectRedis(): Promise<Redis> {
  const client = getRedisClient();
  if (client.status === "wait") {
    await client.connect();
  }
  return client;
}

export async function pingRedis(): Promise<boolean> {
  if (!redisClient || redisClient.status !== "ready") {
    return false;
  }
  try {
    const pong = await redisClient.ping();
    return pong === "PONG";
  } catch {
    return false;
  }
}

export async function disconnectRedis(): Promise<void> {
  if (!redisClient) {
    return;
  }
  const client = redisClient;
  redisClient = null;
  try {
    if (client.status === "ready" || client.status === "connect") {
      await client.quit();
    } else {
      client.disconnect();
    }
    getLogger().info("Redis disconnected cleanly");
  } catch {
    client.disconnect();
  }
}
