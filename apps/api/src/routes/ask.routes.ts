import { Router } from "express";
import { createAskController, type AskControllerDeps } from "../controllers/ask.controller";
import { optionalAuth } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { askBodySchema } from "../schemas/ask.schema";
import { matchIdParamsSchema } from "../schemas/match.schema";
import { asyncHandler } from "../utils/asyncHandler";

export type AskRouterDeps = AskControllerDeps;

export function createAskRouter(deps: AskRouterDeps = {}) {
  const router = Router();
  const controller = createAskController(deps);

  router.post(
    "/:id/ask",
    optionalAuth,
    validate({ params: matchIdParamsSchema, body: askBodySchema }),
    asyncHandler(controller.ask),
  );

  return router;
}
