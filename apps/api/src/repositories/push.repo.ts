import { Types } from "mongoose";
import { PushSubscription, type IPushSubscription } from "../models/PushSubscription";

export interface UpsertPushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  matchId: string;
  userId?: string | null;
}

export class PushSubscriptionRepository {
  async upsert(input: UpsertPushSubscriptionInput): Promise<IPushSubscription> {
    const userObjectId =
      input.userId && Types.ObjectId.isValid(input.userId)
        ? new Types.ObjectId(input.userId)
        : null;

    const doc = await PushSubscription.findOneAndUpdate(
      { endpoint: input.endpoint },
      {
        $set: {
          endpoint: input.endpoint,
          keys: {
            p256dh: input.keys.p256dh,
            auth: input.keys.auth,
          },
          matchId: input.matchId,
          userId: userObjectId,
        },
        $setOnInsert: {
          createdAt: new Date(),
        },
      },
      { upsert: true, new: true },
    ).lean();

    return doc as IPushSubscription;
  }

  async deleteByEndpoint(endpoint: string): Promise<boolean> {
    const res = await PushSubscription.deleteOne({ endpoint });
    return res.deletedCount > 0;
  }

  async findByMatchId(matchId: string): Promise<IPushSubscription[]> {
    const rows = await PushSubscription.find({ matchId }).lean();
    return rows as IPushSubscription[];
  }
}

export const pushSubscriptionRepository = new PushSubscriptionRepository();
