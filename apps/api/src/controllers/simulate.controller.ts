import type { Request, Response } from "express";
import type { z } from "zod";
import { DEMO_MATCH_ID } from "../config/constants";
import type { matchIdParamsSchema } from "../schemas/match.schema";
import type { simulateBodySchema } from "../schemas/simulate.schema";
import { BallEngine, type DemoSimulator } from "../services/simulator";
import { AppError } from "../utils/errors";

export interface SimulateControllerDeps {
  ballEngine?: Pick<BallEngine, "advanceBall">;
  demoSimulator?: Pick<DemoSimulator, "resumeCluster" | "pauseCluster" | "isRunning">;
}

export function createSimulateController(deps: SimulateControllerDeps = {}) {
  const ballEngine = deps.ballEngine ?? new BallEngine();
  const demoSimulator = deps.demoSimulator;

  return {
    async simulate(req: Request, res: Response): Promise<void> {
      const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
      const { action } = req.body as z.infer<typeof simulateBodySchema>;
      const correlationId = req.id ? String(req.id) : undefined;

      if (action === "next") {
        const result = await ballEngine.advanceBall(matchId, undefined, correlationId);
        res.status(200).json({ action: "next", ...result });
        return;
      }

      if (matchId !== DEMO_MATCH_ID) {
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
    },
  };
}
