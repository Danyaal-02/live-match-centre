import { z } from "zod";

export const chatBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message text is required")
    .max(500, "Message text must be 500 characters or fewer"),
});
