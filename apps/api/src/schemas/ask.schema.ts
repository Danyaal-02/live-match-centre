import { z } from "zod";

export const askBodySchema = z.object({
  question: z
    .string()
    .trim()
    .min(1, "Question is required")
    .max(500, "Question must be 500 characters or fewer"),
});
