import { RedisChatRateLimiter, type ChatRateLimiter } from "../middleware/rateLimit";
import type { IMatch } from "../models/Match";
import { chatRepository } from "../repositories/chat.repo";
import { matchRepository } from "../repositories/match.repo";
import type { AuthUser, MatchEventEnvelope, SerializedChatMessage } from "../types";
import { AppError } from "../utils/errors";
import { moderateChatMessage, type ModerationResult } from "./ai";
import { metrics } from "./metrics.service";
import { publishMatchEvent } from "./pubsub.service";

export interface ChatServiceDeps {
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

export class ChatService {
  private readonly findMatch: (matchId: string) => Promise<IMatch | null>;
  private readonly rateLimiter: ChatRateLimiter;
  private readonly moderate: (text: string) => Promise<ModerationResult>;
  private readonly saveMessage: (input: {
    matchId: string;
    userId: string;
    userName: string;
    text: string;
  }) => Promise<SerializedChatMessage>;
  private readonly publish: (envelope: Omit<MatchEventEnvelope, "publishedAt">) => Promise<number>;

  constructor(deps: ChatServiceDeps = {}) {
    this.findMatch = deps.findMatch ?? ((id) => matchRepository.findByMatchId(id));
    this.rateLimiter = deps.rateLimiter ?? new RedisChatRateLimiter();
    this.moderate = deps.moderate ?? ((text) => moderateChatMessage(text));
    this.saveMessage = deps.saveMessage ?? ((input) => chatRepository.create(input));
    this.publish = deps.publish ?? publishMatchEvent;
  }

  async postMessage(
    matchId: string,
    user: AuthUser,
    text: string,
  ): Promise<{ message: SerializedChatMessage } | { rateLimited: true; retryAfterSeconds: number }> {
    const match = await this.findMatch(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const rateResult = await this.rateLimiter.check(matchId, user.id);
    if (!rateResult.allowed) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((rateResult.retryAfterMs ?? rateResult.windowMs) / 1000),
      );
      return { rateLimited: true, retryAfterSeconds };
    }

    const moderation = await this.moderate(text);
    if (moderation.decision === "BLOCK") {
      metrics.incrementModerationBlocks();
      throw new AppError(
        422,
        moderation.reason ?? "Message blocked by moderation",
        "CHAT_MODERATION_BLOCKED",
      );
    }

    const message = await this.saveMessage({
      matchId,
      userId: user.id,
      userName: user.name,
      text,
    });

    await this.publish({
      type: "chat",
      matchId,
      seq: match.lastSeq,
      payload: message as unknown as Record<string, unknown>,
    });

    return { message };
  }
}
