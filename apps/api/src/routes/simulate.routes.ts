import { Router } from "express";
import {
  createSimulateController,
  type SimulateControllerDeps,
} from "../controllers/simulate.controller";
import { requireAuth } from "../middleware/auth";
import { requireAdmin } from "../middleware/requireAdmin";
import { validate } from "../middleware/validate";
import { matchIdParamsSchema } from "../schemas/match.schema";
import { simulateBodySchema } from "../schemas/simulate.schema";
import { asyncHandler } from "../utils/asyncHandler";

export type SimulateRouterDeps = SimulateControllerDeps;

export function createSimulateRouter(deps: SimulateRouterDeps = {}) {
  const router = Router();
  const controller = createSimulateController(deps);

  router.post(
    "/:id/simulate",
    requireAuth,
    requireAdmin,
    validate({ params: matchIdParamsSchema, body: simulateBodySchema }),
    asyncHandler(controller.simulate),
  );

  return router;
}
