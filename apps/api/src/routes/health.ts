import { Router } from "express";
import { pingDatabase } from "../config/db";
import { pingRedis } from "../config/redis";
import { metrics } from "../services/metrics";

export const healthRouter = Router();

healthRouter.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

healthRouter.get("/ready", async (_req, res) => {
  const [mongoOk, redisOk] = await Promise.all([pingDatabase(), pingRedis()]);
  const ready = mongoOk && redisOk;

  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "not_ready",
    checks: {
      mongodb: mongoOk ? "up" : "down",
      redis: redisOk ? "up" : "down",
    },
  });
});

healthRouter.get("/metrics", (_req, res) => {
  res.status(200).json(metrics.snapshot());
});
