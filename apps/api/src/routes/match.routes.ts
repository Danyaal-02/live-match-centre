import { Router } from "express";
import { createMatchController } from "../controllers/match.controller";
import { validate } from "../middleware/validate";
import { ballsQuerySchema, matchIdParamsSchema } from "../schemas/match.schema";
import type { MatchServiceDeps } from "../services/match.service";
import { asyncHandler } from "../utils/asyncHandler";

export type MatchesRouterDeps = MatchServiceDeps;

export function createMatchesRouter(deps: MatchesRouterDeps = {}) {
  const router = Router();
  const controller = createMatchController(deps);

  router.get("/", asyncHandler(controller.listMatches));
  router.get(
    "/:id/balls",
    validate({ params: matchIdParamsSchema, query: ballsQuerySchema }),
    asyncHandler(controller.getBalls),
  );

  return router;
}

export const matchesRouter = createMatchesRouter();
