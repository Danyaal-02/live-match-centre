import { Router } from "express";
import type { HealthControllerDeps } from "../controllers/health.controller";
import { createAskRouter, type AskRouterDeps } from "./ask.routes";
import { authRouter } from "./auth.routes";
import { createChatRouter, type ChatRouterDeps } from "./chat.routes";
import { createDocsRouter } from "./docs.routes";
import { createHealthRouter } from "./health.routes";
import { createMatchesRouter, type MatchesRouterDeps } from "./match.routes";
import {
  createNotificationRouter,
  type NotificationRouterDeps,
} from "./notification.routes";
import { createPredictionsRouter, type PredictionsRouterDeps } from "./prediction.routes";
import { createSimulateRouter, type SimulateRouterDeps } from "./simulate.routes";

export interface ApiRoutesOptions {
  health?: HealthControllerDeps;
  matches?: MatchesRouterDeps;
  simulate?: SimulateRouterDeps;
  predictions?: PredictionsRouterDeps;
  chat?: ChatRouterDeps;
  ask?: AskRouterDeps;
  notifications?: NotificationRouterDeps;
}

export function createApiRouter(options: ApiRoutesOptions = {}) {
  const router = Router();

  router.use("/", createHealthRouter(options.health));
  router.use("/", createDocsRouter());
  router.use("/auth", authRouter);
  router.use("/notifications", createNotificationRouter(options.notifications));
  router.use("/matches", createMatchesRouter(options.matches));
  router.use("/matches", createPredictionsRouter(options.predictions));
  router.use("/matches", createChatRouter(options.chat));
  router.use("/matches", createAskRouter(options.ask));
  router.use("/matches", createSimulateRouter(options.simulate));

  return router;
}
