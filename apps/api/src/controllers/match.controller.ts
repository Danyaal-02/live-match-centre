import type { Request, Response } from "express";
import type { z } from "zod";
import type { ballsQuerySchema, matchIdParamsSchema } from "../schemas/match.schema";
import { MatchService, type MatchServiceDeps } from "../services/match.service";

export function createMatchController(deps: MatchServiceDeps = {}) {
  const service = new MatchService(deps);
  return {
    async listMatches(_req: Request, res: Response): Promise<void> {
      const matches = await service.listMatches();
      res.status(200).json({ matches });
    },
    async getBalls(req: Request, res: Response): Promise<void> {
      const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
      const { since } = req.query as unknown as z.infer<typeof ballsQuerySchema>;
      const balls = await service.getBallsSince(matchId, since);
      res.status(200).json({ balls });
    },
  };
}
