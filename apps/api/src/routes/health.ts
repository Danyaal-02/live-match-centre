import { Router } from "express";
import { pingDatabase } from "../config/db";
import { pingRedis } from "../config/redis";
import { metrics } from "../services/metrics";
import { isPubSubReady } from "../services/pubsub";

export interface HealthRouterDeps {
  pingDatabase?: () => Promise<boolean>;
  pingRedis?: () => Promise<boolean>;
  isPubSubReady?: () => boolean;
}

export function createHealthRouter(deps: HealthRouterDeps = {}) {
  const router = Router();
  const checkDb = deps.pingDatabase ?? pingDatabase;
  const checkRedis = deps.pingRedis ?? pingRedis;
  const checkPubSub = deps.isPubSubReady ?? isPubSubReady;

  router.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  router.get("/ready", async (_req, res) => {
    const [mongoOk, redisOk] = await Promise.all([checkDb(), checkRedis()]);
    const pubSubOk = checkPubSub();
    const ready = mongoOk && redisOk && pubSubOk;

    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "not_ready",
      checks: {
        mongodb: mongoOk ? "up" : "down",
        redis: redisOk ? "up" : "down",
        redisPubSub: pubSubOk ? "up" : "down",
      },
    });
  });

  router.get("/metrics", (_req, res) => {
    res.status(200).json(metrics.snapshot());
  });

  return router;
}

export const healthRouter = createHealthRouter();
