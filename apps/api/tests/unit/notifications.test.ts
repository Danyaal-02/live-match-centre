import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { IPushSubscription } from "../../src/models/PushSubscription";
import {
  subscribePushBodySchema,
  unsubscribePushBodySchema,
} from "../../src/schemas/notification.schema";
import {
  NotificationService,
  buildWicketPushPayload,
  type PushSubscriptionStore,
} from "../../src/services/notification.service";
import type { SerializedBall } from "../../src/types";

function makeBall(overrides: Partial<SerializedBall> = {}): SerializedBall {
  return {
    matchId: "demo",
    cycleId: 1,
    seq: 12,
    innings: 1,
    over: 2,
    ballInOver: 6,
    batter: "V. Kohli",
    bowler: "P. Cummins",
    runsOffBat: 0,
    extras: { type: "none", runs: 0 },
    totalRuns: 0,
    isLegal: true,
    isWicket: true,
    wicketType: "caught",
    scoreSnapshot: {
      runs: 22,
      wickets: 2,
      legalBalls: 12,
      oversDisplay: "2.0",
      runRate: 11,
    },
    commentary: null,
    timestamp: "2026-12-26T10:00:00.000Z",
    ...overrides,
  };
}

function createMemoryStore(): PushSubscriptionStore & { rows: Map<string, IPushSubscription> } {
  const rows = new Map<string, IPushSubscription>();
  return {
    rows,
    async upsert(input) {
      const record: IPushSubscription = {
        endpoint: input.endpoint,
        keys: input.keys,
        matchId: input.matchId,
        userId: null,
        createdAt: new Date(),
      };
      rows.set(input.endpoint, record);
      return record;
    },
    async deleteByEndpoint(endpoint) {
      return rows.delete(endpoint);
    },
    async findByMatchId(matchId) {
      return [...rows.values()].filter((r) => r.matchId === matchId);
    },
  };
}

describe("Bonus — Web Push notifications for wickets", () => {
  it("validates subscribe and unsubscribe payloads with Zod", () => {
    const validSub = subscribePushBodySchema.safeParse({
      matchId: "demo",
      subscription: {
        endpoint: "https://push.example.com/sub/abc",
        keys: { p256dh: "key-p256dh", auth: "key-auth" },
      },
    });
    assert.equal(validSub.success, true);

    const badSub = subscribePushBodySchema.safeParse({
      matchId: "demo",
      subscription: {
        endpoint: "not-a-url",
        keys: { p256dh: "", auth: "key-auth" },
      },
    });
    assert.equal(badSub.success, false);

    assert.equal(
      unsubscribePushBodySchema.safeParse({ endpoint: "https://push.example.com/sub/abc" }).success,
      true,
    );
    assert.equal(unsubscribePushBodySchema.safeParse({ endpoint: "invalid" }).success, false);
  });

  it("reports disabled gracefully when VAPID keys are unset and skips dispatch", async () => {
    const store = createMemoryStore();
    let sends = 0;
    const service = new NotificationService({
      store,
      getVapidKeys: () => ({ subject: "mailto:admin@krikbuzz.local" }),
      sender: {
        async send() {
          sends += 1;
        },
      },
    });

    assert.deepEqual(service.getVapidConfig(), { enabled: false, publicKey: null });
    await service.subscribe({
      matchId: "demo",
      endpoint: "https://push.example.com/sub/1",
      keys: { p256dh: "p1", auth: "a1" },
    });
    await service.notifyWicket(makeBall());
    assert.equal(sends, 0);
  });

  it("dispatches wicket alerts, ignores non-wickets, and removes stale 404/410 subscriptions", async () => {
    const store = createMemoryStore();
    const sent: Array<{ endpoint: string; payload: string }> = [];
    const service = new NotificationService({
      store,
      getVapidKeys: () => ({
        publicKey: "pub-key",
        privateKey: "priv-key",
        subject: "mailto:admin@krikbuzz.local",
      }),
      sender: {
        async send(sub, payload) {
          if (sub.endpoint.endsWith("/gone")) {
            throw Object.assign(new Error("Gone"), { statusCode: 410 });
          }
          if (sub.endpoint.endsWith("/missing")) {
            throw Object.assign(new Error("Not found"), { statusCode: 404 });
          }
          if (sub.endpoint.endsWith("/err")) {
            throw Object.assign(new Error("Temp error"), { statusCode: 500 });
          }
          sent.push({ endpoint: sub.endpoint, payload });
        },
      },
    });

    assert.deepEqual(service.getVapidConfig(), { enabled: true, publicKey: "pub-key" });

    for (const suffix of ["ok", "gone", "missing", "err"]) {
      await service.subscribe({
        matchId: "demo",
        endpoint: `https://push.example.com/sub/${suffix}`,
        keys: { p256dh: `p-${suffix}`, auth: `a-${suffix}` },
      });
    }

    // Non-wicket must not notify.
    await service.notifyWicket(makeBall({ isWicket: false, wicketType: null }));
    assert.equal(sent.length, 0);

    // Wicket sends payload to healthy sub, deletes 404 & 410, keeps 500 & ok without throwing.
    const wicketBall = makeBall();
    await service.notifyWicket(wicketBall);

    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.endpoint, "https://push.example.com/sub/ok");
    assert.deepEqual(JSON.parse(sent[0]!.payload), buildWicketPushPayload(wicketBall));
    assert.equal(store.rows.has("https://push.example.com/sub/gone"), false);
    assert.equal(store.rows.has("https://push.example.com/sub/missing"), false);
    assert.equal(store.rows.has("https://push.example.com/sub/ok"), true);
    assert.equal(store.rows.has("https://push.example.com/sub/err"), true);

    const removed = await service.unsubscribe("https://push.example.com/sub/ok");
    assert.deepEqual(removed, { unsubscribed: true, removed: true });
  });
});
