import { Router } from "express";
import { z } from "zod";
import { optionalAuth } from "../middleware/auth";
import { validate } from "../middleware/validate";
import { answerMatchQuestion, type AskAnswerResult } from "../services/ai";
import { MatchStatsService, type MatchStatsContext } from "../services/stats";

const matchIdParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Match ID is required")
    .max(64, "Match ID is too long")
    .regex(/^[a-zA-Z0-9_-]+$/, "Match ID contains invalid characters"),
});

const askBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Question is required")
    .max(500, "Question must be 500 characters or fewer"),
});

export interface AskRouterDeps {
  getStatsContext?: (matchId: string) => Promise<MatchStatsContext>;
  answer?: (question: string, context: MatchStatsContext) => Promise<AskAnswerResult>;
}

export function createAskRouter(deps: AskRouterDeps = {}) {
  const router = Router();
  const statsService = new MatchStatsService();
  const getStatsContext =
    deps.getStatsContext ?? ((matchId: string) => statsService.getMatchStatsContext(matchId));
  const answer =
    deps.answer ?? ((question: string, context: MatchStatsContext) => answerMatchQuestion(question, context));

  router.post(
    "/:id/ask",
    optionalAuth,
    validate({ params: matchIdParamsSchema, body: askBodySchema }),
    async (req, res, next) => {
      try {
        const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
        const { question } = req.body as z.infer<typeof askBodySchema>;

        const context = await getStatsContext(matchId);
        const result = await answer(question, context);

        res.status(200).json({ answer: result.answer });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
