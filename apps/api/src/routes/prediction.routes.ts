import { Router } from "express";
import {
  createPredictionController,
  type PredictionControllerDeps,
} from "../controllers/prediction.controller";
import { requireAuth } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { matchIdParamsSchema } from "../schemas/match.schema";
import {
  createPredictionBodySchema,
  leaderboardQuerySchema,
} from "../schemas/prediction.schema";
import { asyncHandler } from "../utils/asyncHandler";

export type PredictionsRouterDeps = PredictionControllerDeps;

export function createPredictionsRouter(deps: PredictionsRouterDeps = {}) {
  const router = Router();
  const controller = createPredictionController(deps);

  router.post(
    "/:id/predictions",
    requireAuth,
    validate({ params: matchIdParamsSchema, body: createPredictionBodySchema }),
    asyncHandler(controller.placePrediction),
  );

  router.get(
    "/:id/leaderboard",
    validate({ params: matchIdParamsSchema, query: leaderboardQuerySchema }),
    asyncHandler(controller.getLeaderboard),
  );

  return router;
}
