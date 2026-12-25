import { Router } from "express";
import { Types } from "mongoose";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";
import { validate } from "../middleware/validate";
import { ChatMessage } from "../models/ChatMessage";
import { Match, type IMatch } from "../models/Match";
import { moderateChatMessage, type ModerationResult } from "../services/ai";
import { RedisChatRateLimiter, type ChatRateLimiter } from "../services/chatRateLimit";
import { metrics } from "../services/metrics";
import { publishMatchEvent, type MatchEventEnvelope } from "../services/pubsub";

const matchIdParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .min(1, "Match ID is required")
    .max(64, "Match ID is too long")
    .regex(/^[a-zA-Z0-9_-]+$/, "Match ID contains invalid characters"),
});

const chatBodySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Message text is required")
    .max(500, "Message text must be 500 characters or fewer"),
});

export interface SerializedChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface ChatRouterDeps {
  findMatch?: (matchId: string) => Promise<IMatch | null>;
  rateLimiter?: ChatRateLimiter;
  moderate?: (text: string) => Promise<ModerationResult>;
  saveMessage?: (input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }) => Promise<SerializedChatMessage>;
  publish?: (envelope: Omit<MatchEventEnvelope, "publishedAt">) => Promise<number>;
}

async function defaultSaveMessage(input: {
  matchId: string;
  userId: string;
  userName: string;
  text: string;
}): Promise<SerializedChatMessage> {
  if (!Types.ObjectId.isValid(input.userId)) {
    throw new AppError(400, "Invalid user identifier", "INVALID_USER_ID");
  }
  const created = await ChatMessage.create({
    matchId: input.matchId,
    userId: new Types.ObjectId(input.userId),
    userName: input.userName,
    text: input.text,
  });
  return {
    id: created._id.toString(),
    matchId: created.matchId,
    userId: created.userId.toString(),
    userName: created.userName,
    text: created.text,
    createdAt: created.createdAt.toISOString(),
  };
}

export function createChatRouter(deps: ChatRouterDeps = {}) {
  const router = Router();
  const findMatch =
    deps.findMatch ?? ((matchId: string) => Match.findOne({ matchId }).lean<IMatch>());
  const rateLimiter = deps.rateLimiter ?? new RedisChatRateLimiter();
  const moderate = deps.moderate ?? ((text: string) => moderateChatMessage(text));
  const saveMessage = deps.saveMessage ?? defaultSaveMessage;
  const publish = deps.publish ?? publishMatchEvent;

  router.post(
    "/:id/chat",
    requireAuth,
    validate({ params: matchIdParamsSchema, body: chatBodySchema }),
    async (req, res, next) => {
      try {
        const { id: matchId } = req.params as z.infer<typeof matchIdParamsSchema>;
        const { text } = req.body as z.infer<typeof chatBodySchema>;
        const user = req.authUser!;

        const match = await findMatch(matchId);
        if (!match) {
          throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
        }

        const rateResult = await rateLimiter.check(matchId, user.id);
        if (!rateResult.allowed) {
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((rateResult.retryAfterMs ?? rateResult.windowMs) / 1000),
          );
          res.setHeader("Retry-After", String(retryAfterSeconds));
          throw new AppError(
            429,
            "Rate limit exceeded: max 5 messages per 10 seconds",
            "CHAT_RATE_LIMITED",
            { retryAfterSeconds },
          );
        }

        const moderation = await moderate(text);
        if (moderation.decision === "BLOCK") {
          metrics.incrementModerationBlocks();
          throw new AppError(
            422,
            moderation.reason ?? "Message blocked by moderation",
            "CHAT_MODERATION_BLOCKED",
          );
        }

        const message = await saveMessage({
          matchId,
          userId: user.id,
          userName: user.name,
          text,
        });

        await publish({
          type: "chat",
          matchId,
          seq: match.lastSeq,
          payload: message as unknown as Record<string, unknown>,
        });

        res.status(201).json({ message });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
