import { requestJson } from "./client";

export interface VapidPublicKeyResponse {
  enabled: boolean;
  publicKey: string | null;
}

export interface BrowserPushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export async function fetchVapidPublicKey(): Promise<VapidPublicKeyResponse> {
  return requestJson<VapidPublicKeyResponse>("/api/notifications/vapid-public-key");
}

export async function subscribePushAlerts(
  matchId: string,
  subscription: BrowserPushSubscriptionPayload,
  token?: string | null,
): Promise<{ subscribed: true; endpoint: string; matchId: string }> {
  return requestJson("/api/notifications/subscribe", {
    method: "POST",
    token,
    body: { matchId, subscription },
  });
}

export async function unsubscribePushAlerts(
  endpoint: string,
): Promise<{ unsubscribed: true; removed: boolean }> {
  return requestJson("/api/notifications/unsubscribe", {
    method: "DELETE",
    body: { endpoint },
  });
}
