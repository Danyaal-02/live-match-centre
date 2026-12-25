import { z } from "zod";

export const createPredictionBodySchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]),
  over: z.number().int().min(1, "Over must be a positive integer"),
  bucket: z.enum(["0-5", "6-10", "11+"]),
});

export const leaderboardQuerySchema = z.object({
  cycle: z.enum(["all", "current"]).default("all"),
});
