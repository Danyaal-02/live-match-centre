import type { Request, Response } from "express";
import type { z } from "zod";
import type { matchIdParamsSchema } from "../schemas/match.schema";
import type {
  createPredictionBodySchema,
  leaderboardQuerySchema,
} from "../schemas/prediction.schema";
import { PredictionService } from "../services/prediction.service";

export interface PredictionControllerDeps {
  predictionService?: Pick<PredictionService, "placePrediction" | "getLeaderboard">;
}

export function createPredictionController(deps: PredictionControllerDeps = {}) {
  const predictionService = deps.predictionService ?? new PredictionService();
  return {
    async placePrediction(req: Request, res: Response): Promise<void> {
      const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
      const { innings, over, bucket } = req.body as z.infer<typeof createPredictionBodySchema>;
      const userId = req.authUser!.id;
      const prediction = await predictionService.placePrediction({
        matchId,
        userId,
        innings,
        over,
        bucket,
      });
      res.status(201).json({ prediction });
    },
    async getLeaderboard(req: Request, res: Response): Promise<void> {
      const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
      const { cycle } = req.query as unknown as z.infer<typeof leaderboardQuerySchema>;
      const leaderboard = await predictionService.getLeaderboard(matchId, cycle);
      res.status(200).json({ leaderboard });
    },
  };
}
