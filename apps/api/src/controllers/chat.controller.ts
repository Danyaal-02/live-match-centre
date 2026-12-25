import type { Request, Response } from "express";
import type { z } from "zod";
import type { chatBodySchema } from "../schemas/chat.schema";
import type { matchIdParamsSchema } from "../schemas/match.schema";
import { ChatService, type ChatServiceDeps } from "../services/chat.service";
import { AppError } from "../utils/errors";

export function createChatController(deps: ChatServiceDeps = {}) {
  const service = new ChatService(deps);
  return {
    async postMessage(req: Request, res: Response): Promise<void> {
      const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
      const { text } = req.body as z.infer<typeof chatBodySchema>;
      const user = req.authUser!;

      const result = await service.postMessage(matchId, user, text);
      if ("rateLimited" in result) {
        res.setHeader("Retry-After", String(result.retryAfterSeconds));
        throw new AppError(
          429,
          "Rate limit exceeded: max 5 messages per 10 seconds",
          "CHAT_RATE_LIMITED",
          { retryAfterSeconds: result.retryAfterSeconds },
        );
      }

      res.status(201).json({ message: result.message });
    },
  };
}
