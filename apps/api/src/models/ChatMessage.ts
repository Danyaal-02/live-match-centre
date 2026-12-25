import { Schema, model, type Document, type Model, type Types } from "mongoose";

export interface IChatMessage {
  matchId: string;
  userId: Types.ObjectId;
  userName: string;
  text: string;
  createdAt: Date;
}

export interface ChatMessageDocument extends IChatMessage, Document {}

const chatMessageSchema = new Schema<ChatMessageDocument>(
  {
    matchId: {
      type: String,
      required: true,
      trim: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    userName: {
      type: String,
      required: true,
      trim: true,
    },
    text: {
      type: String,
      required: true,
      trim: true,
    },
    createdAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    versionKey: false,
  },
);

chatMessageSchema.index({ matchId: 1, createdAt: -1 });

export const ChatMessage: Model<ChatMessageDocument> = model<ChatMessageDocument>(
  "ChatMessage",
  chatMessageSchema,
);
