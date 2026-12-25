import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { requireAdmin } from "../middleware/requireAdmin";
import { validate } from "../middleware/validate";
import { BallEngine, type DemoSimulator } from "../services/simulator";

const matchIdParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Match ID is required")
    .max(64, "Match ID is too long")
    .regex(/^[a-zA-Z0-9_-]+$/, "Match ID contains invalid characters"),
});

const simulateBodySchema = z
  .object({
    action: z.enum(["next", "start", "stop"]).default("next"),
  })
  .default({ action: "next" });

export interface SimulateRouterDeps {
  ballEngine?: Pick<BallEngine, "advanceBall">;
  demoSimulator?: Pick<DemoSimulator, "resumeCluster" | "pauseCluster" | "isRunning">;
}

export function createSimulateRouter(deps: SimulateRouterDeps = {}) {
  const router = Router();
  const ballEngine = deps.ballEngine ?? new BallEngine();
  const demoSimulator = deps.demoSimulator;

  router.post(
    "/:id/simulate",
    requireAuth,
    requireAdmin,
    validate({ params: matchIdParamsSchema, body: simulateBodySchema }),
    async (req, res, next) => {
      try {
        const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
        const { action } = req.body as z.infer<typeof simulateBodySchema>;
        const correlationId = req.id ? String(req.id) : undefined;

        if (action === "next") {
          const result = await ballEngine.advanceBall(matchId, undefined, correlationId);
          res.status(200).json({
            action: "next",
            ...result,
          });
          return;
        }

        if (matchId !== "demo") {
          throw new AppError(
            400,
            "Continuous simulator start/stop is only supported for the 'demo' match",
            "SIMULATOR_UNSUPPORTED_MATCH",
          );
        }

        if (!demoSimulator) {
          throw new AppError(503, "Demo simulator is not configured", "SIMULATOR_UNAVAILABLE");
        }

        if (action === "start") {
          const resumed = await demoSimulator.resumeCluster();
          res.status(200).json({
            action: "start",
            running: demoSimulator.isRunning(),
            paused: false,
            alreadyRunning: !resumed,
          });
          return;
        }

        await demoSimulator.pauseCluster();
        res.status(200).json({
          action: "stop",
          running: false,
          paused: true,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
