import type { Request, Response } from "express";
import { pingDatabase } from "../config/db";
import { pingRedis } from "../config/redis";
import { metrics } from "../services/metrics.service";
import { isPubSubReady } from "../services/pubsub.service";

export interface HealthControllerDeps {
  pingDatabase?: () => Promise<boolean>;
  pingRedis?: () => Promise<boolean>;
  isPubSubReady?: () => boolean;
}

export function createHealthController(deps: HealthControllerDeps = {}) {
  const checkDb = deps.pingDatabase ?? pingDatabase;
  const checkRedis = deps.pingRedis ?? pingRedis;
  const checkPubSub = deps.isPubSubReady ?? isPubSubReady;

  return {
    health(_req: Request, res: Response): void {
      res.status(200).json({ status: "ok" });
    },
    async ready(_req: Request, res: Response): Promise<void> {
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
    },
    metrics(_req: Request, res: Response): void {
      res.status(200).json(metrics.snapshot());
    },
    async prometheusMetrics(_req: Request, res: Response): Promise<void> {
      const body = await metrics.renderPrometheus();
      res.setHeader("Content-Type", metrics.prometheusContentType);
      res.status(200).send(body);
    },
  };
}
