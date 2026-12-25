import type { Request, Response } from "express";
import type { z } from "zod";
import type { askBodySchema } from "../schemas/ask.schema";
import type { matchIdParamsSchema } from "../schemas/match.schema";
import { answerMatchQuestion, type AskAnswerResult } from "../services/ai";
import { MatchStatsService, type MatchStatsContext } from "../services/stats.service";

export interface AskControllerDeps {
  getStatsContext?: (matchId: string) => Promise<MatchStatsContext>;
  answer?: (question: string, context: MatchStatsContext) => Promise<AskAnswerResult>;
}

export function createAskController(deps: AskControllerDeps = {}) {
  const statsService = new MatchStatsService();
  const getStatsContext =
    deps.getStatsContext ?? ((matchId: string) => statsService.getMatchStatsContext(matchId));
  const answer =
    deps.answer ??
    ((question: string, context: MatchStatsContext) => answerMatchQuestion(question, context));

  return {
    async ask(req: Request, res: Response): Promise<void> {
      const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
      const { question } = req.body as z.infer<typeof askBodySchema>;
      const context = await getStatsContext(matchId);
      const result = await answer(question, context);
      res.status(200).json({ answer: result.answer });
    },
  };
}
