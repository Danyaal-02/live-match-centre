import type Redis from "ioredis";
import { z } from "zod";
import { getLogger } from "../config/logger";
import { getRedisClient } from "../config/redis";

export const MATCH_EVENTS_PATTERN = "match:*:events";

export const matchEventTypeSchema = z.enum([
  "ball",
  "commentary",
  "chat",
  "innings_summary",
  "leaderboard",
  "cycle_reset",
]);

export type MatchEventType = z.infer<typeof matchEventTypeSchema>;

export const matchEventEnvelopeSchema = z.object({
  type: matchEventTypeSchema,
  matchId: z.string().min(1),
  seq: z.number().int().min(0),
  payload: z.record(z.unknown()),
  publishedAt: z.number().finite().optional(),
});

export type MatchEventEnvelope = z.infer<typeof matchEventEnvelopeSchema>;

export type MatchEventListener = (envelope: MatchEventEnvelope) => void;

export function matchEventsChannel(matchId: string): string {
  return `match:${matchId}:events`;
}

let subscriberClient: Redis | null = null;
let subscribed = false;
const listeners = new Set<MatchEventListener>();

function handlePMessage(_pattern: string, channel: string, rawMessage: string): void {
  const logger = getLogger();
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawMessage);
  } catch (err) {
    logger.warn({ err, channel }, "Failed to parse Redis match event JSON");
    return;
  }

  const parsed = matchEventEnvelopeSchema.safeParse(parsedJson);
  if (!parsed.success) {
    logger.warn({ channel, issues: parsed.error.issues }, "Invalid Redis match event envelope");
    return;
  }

  for (const listener of listeners) {
    try {
      listener(parsed.data);
    } catch (err) {
      logger.error({ err, matchId: parsed.data.matchId }, "Match event listener threw");
    }
  }
}

export async function publishMatchEvent(
  envelope: Omit<MatchEventEnvelope, "publishedAt">,
  redis: Redis = getRedisClient(),
): Promise<number> {
  const channel = matchEventsChannel(envelope.matchId);
  const fullEnvelope: MatchEventEnvelope = {
    ...envelope,
    publishedAt: Date.now(),
  };
  return redis.publish(channel, JSON.stringify(fullEnvelope));
}

export async function subscribeMatchEvents(listener: MatchEventListener): Promise<() => void> {
  listeners.add(listener);

  if (!subscriberClient) {
    const logger = getLogger();
    subscriberClient = getRedisClient().duplicate();
    subscriberClient.on("error", (err) => {
      logger.error({ err }, "Redis pub/sub subscriber error");
    });
    subscriberClient.on("pmessage", handlePMessage);
  }

  if (subscriberClient.status === "wait") {
    await subscriberClient.connect();
  }

  if (!subscribed) {
    await subscriberClient.psubscribe(MATCH_EVENTS_PATTERN);
    subscribed = true;
    getLogger().info({ pattern: MATCH_EVENTS_PATTERN }, "Subscribed to Redis match events");
  }

  return () => {
    listeners.delete(listener);
  };
}

export async function disconnectPubSub(): Promise<void> {
  listeners.clear();
  subscribed = false;

  if (!subscriberClient) {
    return;
  }

  const client = subscriberClient;
  subscriberClient = null;
  client.removeListener("pmessage", handlePMessage);

  try {
    if (client.status === "ready" || client.status === "connect") {
      await client.quit();
    } else {
      client.disconnect();
    }
    getLogger().info("Redis pub/sub subscriber disconnected cleanly");
  } catch {
    client.disconnect();
  }
}
