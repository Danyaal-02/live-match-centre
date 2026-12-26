import { z } from "zod";

export const subscribePushBodySchema = z.object({
  matchId: z.string().trim().min(1).max(100),
  subscription: z.object({
    endpoint: z.string().trim().url().max(2048),
    keys: z.object({
      p256dh: z.string().trim().min(1).max(512),
      auth: z.string().trim().min(1).max(512),
    }),
  }),
});

export const unsubscribePushBodySchema = z.object({
  endpoint: z.string().trim().url().max(2048),
});

export type SubscribePushBody = z.infer<typeof subscribePushBodySchema>;
export type UnsubscribePushBody = z.infer<typeof unsubscribePushBodySchema>;
