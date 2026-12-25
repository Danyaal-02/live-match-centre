import { z } from "zod";

export const matchIdParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Match ID is required")
    .max(64, "Match ID is too long")
    .regex(/^[a-zA-Z0-9_-]+$/, "Match ID contains invalid characters"),
});

export const ballsQuerySchema = z.object({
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
