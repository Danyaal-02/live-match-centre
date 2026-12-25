import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { PredictionService } from "../services/predictions";

const matchIdParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Match ID is required")
    .max(64, "Match ID is too long")
    .regex(/^[a-zA-Z0-9_-]+$/, "Match ID contains invalid characters"),
});

const createPredictionBodySchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1, "Over must be a positive integer"),
  bucket: z.enum(["0-5", "6-10", "11+"]),
});

const leaderboardQuerySchema = z.object({
  cycle: z.enum(["all", "current"]).default("all"),
});

export interface PredictionsRouterDeps {
  predictionService?: Pick<PredictionService, "placePrediction" | "getLeaderboard">;
}

export function createPredictionsRouter(deps: PredictionsRouterDeps = {}) {
  const router = Router();
  const predictionService = deps.predictionService ?? new PredictionService();

  router.post(
    "/:id/predictions",
    requireAuth,
    validate({ params: matchIdParamsSchema, body: createPredictionBodySchema }),
    async (req, res, next) => {
      try {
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
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    "/:id/leaderboard",
    validate({ params: matchIdParamsSchema, query: leaderboardQuerySchema }),
    async (req, res, next) => {
      try {
        const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
        const { cycle } = req.query as unknown as z.infer<typeof leaderboardQuerySchema>;

        const leaderboard = await predictionService.getLeaderboard(matchId, cycle);
        res.status(200).json({ leaderboard });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
