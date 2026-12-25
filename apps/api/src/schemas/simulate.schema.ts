import { z } from "zod";

export const simulateBodySchema = z
  .object({
    action: z.enum(["next", "start", "stop"]).default("next"),
  })
  .default({ action: "next" });
