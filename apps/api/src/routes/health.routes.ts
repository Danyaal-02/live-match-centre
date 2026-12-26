import { Router } from "express";
import {
  createHealthController,
  type HealthControllerDeps,
} from "../controllers/health.controller";
import { asyncHandler } from "../utils/asyncHandler";

export function createHealthRouter(deps: HealthControllerDeps = {}) {
  const router = Router();
  const controller = createHealthController(deps);

  router.get("/health", controller.health);
  router.get("/ready", asyncHandler(controller.ready));
  router.get("/metrics", controller.metrics);
  router.get("/metrics/prometheus", asyncHandler(controller.prometheusMetrics));

  return router;
}

export const healthRouter = createHealthRouter();
