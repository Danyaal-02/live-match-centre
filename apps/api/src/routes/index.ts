import { Router } from "express";
import { createAskRouter, type AskRouterDeps } from "./ask.routes";
import { authRouter } from "./auth.routes";
import { createChatRouter, type ChatRouterDeps } from "./chat.routes";
import { createHealthRouter } from "./health.routes";
import type { HealthControllerDeps } from "../controllers/health.controller";
import { createMatchesRouter, type MatchesRouterDeps } from "./match.routes";
import { createPredictionsRouter, type PredictionsRouterDeps } from "./prediction.routes";
import { createSimulateRouter, type SimulateRouterDeps } from "./simulate.routes";

export interface ApiRoutesOptions {
  health?: HealthControllerDeps;
  matches?: MatchesRouterDeps;
  simulate?: SimulateRouterDeps;
  predictions?: PredictionsRouterDeps;
  chat?: ChatRouterDeps;
  ask?: AskRouterDeps;
}

export function createApiRouter(options: ApiRoutesOptions = {}) {
  const router = Router();

  router.use("/", createHealthRouter(options.health));
  router.use("/auth", authRouter);
  router.use("/matches", createMatchesRouter(options.matches));
  router.use("/matches", createPredictionsRouter(options.predictions));
  router.use("/matches", createChatRouter(options.chat));
  router.use("/matches", createAskRouter(options.ask));
  router.use("/matches", createSimulateRouter(options.simulate));

  return router;
}
