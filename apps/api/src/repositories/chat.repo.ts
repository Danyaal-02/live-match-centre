import { Types } from "mongoose";
import { ChatMessage } from "../models/ChatMessage";
import type { SerializedChatMessage } from "../types";
import { AppError } from "../utils/errors";

export class MongooseChatRepository {
  async create(input: {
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

  async ensureIndexes(): Promise<void> {
    await ChatMessage.createIndexes();
  }
}

export const chatRepository = new MongooseChatRepository();
