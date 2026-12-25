import { z } from "zod";

export const matchEventTypeSchema = z.enum([
  "ball",
  "commentary",
  "chat",
  "innings_summary",
  "leaderboard",
  "cycle_reset",
]);

export const matchEventEnvelopeSchema = z.object({
  type: matchEventTypeSchema,
  matchId: z.string().min(1),
  seq: z.number().int().min(0),
  payload: z.record(z.unknown()),
  publishedAt: z.number().finite().optional(),
});

export const wsHandshakeQuerySchema = z.object({
  matchId: z
    .string()
    .trim()
    .min(1, "matchId is required")
    .max(64, "matchId is too long")
    .regex(/^[a-zA-Z0-9_-]+$/, "matchId contains invalid characters"),
  since: z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === "") {
        return undefined;
      }
      return value;
    },
    z.coerce.number().int().min(0).optional(),
  ),
});
