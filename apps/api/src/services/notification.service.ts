import webpush from "web-push";
import { getEnv } from "../config/env";
import { getLogger } from "../config/logger";
import type { IPushSubscription } from "../models/PushSubscription";
import {
  pushSubscriptionRepository,
  type UpsertPushSubscriptionInput,
} from "../repositories/push.repo";
import type { SerializedBall } from "../types";

export interface PushSubscriptionStore {
  upsert(input: UpsertPushSubscriptionInput): Promise<IPushSubscription>;
  deleteByEndpoint(endpoint: string): Promise<boolean>;
  findByMatchId(matchId: string): Promise<IPushSubscription[]>;
}

export interface WicketPushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  matchId: string;
  seq: number;
}

export interface PushSendResult {
  statusCode?: number;
}

export interface PushSender {
  send(
    subscription: Pick<IPushSubscription, "endpoint" | "keys">,
    payload: string,
  ): Promise<PushSendResult | void>;
}

export interface VapidConfig {
  enabled: boolean;
  publicKey: string | null;
}

export interface WicketNotifier {
  notifyWicket(ball: SerializedBall): Promise<void>;
}

export interface NotificationServiceOptions {
  store?: PushSubscriptionStore;
  sender?: PushSender;
  getVapidKeys?: () => { publicKey?: string; privateKey?: string; subject: string };
}

class DefaultWebPushSender implements PushSender {
  private configuredKeyPair: string | null = null;

  constructor(
    private readonly getVapidKeys: () => {
      publicKey?: string;
      privateKey?: string;
      subject: string;
    },
  ) {}

  async send(
    subscription: Pick<IPushSubscription, "endpoint" | "keys">,
    payload: string,
  ): Promise<PushSendResult | void> {
    const { publicKey, privateKey, subject } = this.getVapidKeys();
    if (!publicKey || !privateKey) {
      return;
    }
    const pairKey = `${subject}:${publicKey}`;
    if (this.configuredKeyPair !== pairKey) {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.configuredKeyPair = pairKey;
    }
    const result = await webpush.sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: {
          p256dh: subscription.keys.p256dh,
          auth: subscription.keys.auth,
        },
      },
      payload,
      { TTL: 60, urgency: "high" },
    );
    return { statusCode: result.statusCode };
  }
}

export function buildWicketPushPayload(ball: SerializedBall): WicketPushPayload {
  const dismissal = ball.wicketType ? ball.wicketType.replace("_", " ") : "out";
  return {
    title: `WICKET! ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets} (${ball.scoreSnapshot.oversDisplay})`,
    body: `${ball.batter} is ${dismissal} off ${ball.bowler}.`,
    url: `/matches/${encodeURIComponent(ball.matchId)}`,
    tag: `wicket-${ball.matchId}-${ball.seq}`,
    matchId: ball.matchId,
    seq: ball.seq,
  };
}

function getStatusCode(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "statusCode" in err) {
    const code = (err as { statusCode?: unknown }).statusCode;
    return typeof code === "number" ? code : undefined;
  }
  return undefined;
}

export class NotificationService implements WicketNotifier {
  private readonly store: PushSubscriptionStore;
  private readonly sender: PushSender;
  private readonly getVapidKeys: () => {
    publicKey?: string;
    privateKey?: string;
    subject: string;
  };

  constructor(options: NotificationServiceOptions = {}) {
    this.store = options.store ?? pushSubscriptionRepository;
    this.getVapidKeys =
      options.getVapidKeys ??
      (() => {
        const env = getEnv();
        return {
          publicKey: env.VAPID_PUBLIC_KEY,
          privateKey: env.VAPID_PRIVATE_KEY,
          subject: env.VAPID_SUBJECT,
        };
      });
    this.sender = options.sender ?? new DefaultWebPushSender(this.getVapidKeys);
  }

  getVapidConfig(): VapidConfig {
    const { publicKey, privateKey } = this.getVapidKeys();
    if (!publicKey || !privateKey) {
      return { enabled: false, publicKey: null };
    }
    return { enabled: true, publicKey };
  }

  async subscribe(input: UpsertPushSubscriptionInput): Promise<{
    subscribed: true;
    endpoint: string;
    matchId: string;
  }> {
    const saved = await this.store.upsert(input);
    return {
      subscribed: true,
      endpoint: saved.endpoint,
      matchId: saved.matchId,
    };
  }

  async unsubscribe(endpoint: string): Promise<{ unsubscribed: true; removed: boolean }> {
    const removed = await this.store.deleteByEndpoint(endpoint);
    return { unsubscribed: true, removed };
  }

  async notifyWicket(ball: SerializedBall): Promise<void> {
    if (!ball.isWicket || !this.getVapidConfig().enabled) {
      return;
    }

    const logger = getLogger();
    const subscriptions = await this.store.findByMatchId(ball.matchId);
    if (subscriptions.length === 0) {
      return;
    }

    const payload = JSON.stringify(buildWicketPushPayload(ball));
    const outcomes = await Promise.allSettled(
      subscriptions.map((sub) => this.sender.send(sub, payload)),
    );

    await Promise.allSettled(
      outcomes.map(async (result, index) => {
        if (result.status === "fulfilled") {
          const statusCode =
            result.value && typeof result.value.statusCode === "number"
              ? result.value.statusCode
              : undefined;
          logger.info(
            { matchId: ball.matchId, seq: ball.seq, statusCode },
            "Wicket push notification sent",
          );
          return;
        }
        const sub = subscriptions[index];
        const statusCode = getStatusCode(result.reason);
        if (sub && (statusCode === 404 || statusCode === 410)) {
          await this.store.deleteByEndpoint(sub.endpoint);
          logger.info(
            { matchId: ball.matchId, seq: ball.seq, statusCode },
            "Removed expired push subscription",
          );
          return;
        }
        logger.warn(
          { err: result.reason, matchId: ball.matchId, seq: ball.seq, statusCode },
          "Failed to deliver wicket push notification",
        );
      }),
    );
  }
}

export const notificationService = new NotificationService();
