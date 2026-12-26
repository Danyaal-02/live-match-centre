import { Schema, model, type Document, type Model, type Types } from "mongoose";

export interface IPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  matchId: string;
  userId?: Types.ObjectId | null;
  createdAt: Date;
}

export interface PushSubscriptionDocument extends IPushSubscription, Document {}

const pushSubscriptionSchema = new Schema<PushSubscriptionDocument>(
  {
    endpoint: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    keys: {
      p256dh: {
        type: String,
        required: true,
        trim: true,
      },
      auth: {
        type: String,
        required: true,
        trim: true,
      },
    },
    matchId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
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

export const PushSubscription: Model<PushSubscriptionDocument> = model<PushSubscriptionDocument>(
  "PushSubscription",
  pushSubscriptionSchema,
);
