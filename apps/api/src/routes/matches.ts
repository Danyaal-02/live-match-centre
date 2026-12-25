import { Router } from "express";
import { z } from "zod";
import { AppError } from "../middleware/errorHandler";
import { validate } from "../middleware/validate";
import { Ball, type IBall } from "../models/Ball";
import { Match, type IMatch } from "../models/Match";
import { serializeBall, serializeMatch } from "../services/scoring";

const matchIdParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Match ID is required")
    .max(64, "Match ID is too long")
    .regex(/^[a-zA-Z0-9_-]+$/, "Match ID contains invalid characters"),
});

const ballsQuerySchema = z.object({
  since: z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === "") {
        return 0;
      }
      return value;
    },
    z.coerce.number().int().min(0, "since must be a non-negative integer"),
  ),
});

export interface MatchesRouterDeps {
  listMatches?: () => Promise<IMatch[]>;
  findMatch?: (matchId: string) => Promise<IMatch | null>;
  findBallsSince?: (matchId: string, since: number) => Promise<IBall[]>;
}

export function createMatchesRouter(deps: MatchesRouterDeps = {}) {
  const router = Router();

  const listMatches =
    deps.listMatches ?? (() => Match.find().sort({ matchId: 1 }).lean<IMatch[]>());
  const findMatch =
    deps.findMatch ?? ((matchId: string) => Match.findOne({ matchId }).lean<IMatch>());
  const findBallsSince =
    deps.findBallsSince ??
    ((matchId: string, since: number) =>
      Ball.find({ matchId, seq: { $gt: since } })
        .sort({ seq: 1 })
        .lean<IBall[]>());

  router.get("/", async (_req, res, next) => {
    try {
      const matches = await listMatches();
      res.status(200).json({ matches: matches.map(serializeMatch) });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    "/:id/balls",
    validate({ params: matchIdParamsSchema, query: ballsQuerySchema }),
    async (req, res, next) => {
      try {
        const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
        const { since } = req.query as unknown as z.infer<typeof ballsQuerySchema>;

        const match = await findMatch(matchId);
        if (!match) {
          throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
        }

        const balls = await findBallsSince(matchId, since);
        res.status(200).json({ balls: balls.map(serializeBall) });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export const matchesRouter = createMatchesRouter();
