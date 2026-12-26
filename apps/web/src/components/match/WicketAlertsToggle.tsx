"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useAuthContext } from "../../context/AuthContext";
import {
  fetchVapidPublicKey,
  subscribePushAlerts,
  unsubscribePushAlerts,
} from "../../lib/api/notifications.api";

const SW_READY_TIMEOUT_MS = 3_000;

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

function arrayBufferToBase64(buffer: ArrayBuffer | null): string {
  if (!buffer) return "";
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return window.btoa(binary);
}

async function resolveServiceWorkerRegistration(
  timeoutMs = SW_READY_TIMEOUT_MS,
): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (!existing) {
    throw new Error(
      "Service worker is not registered. Run the production build to enable wicket alerts.",
    );
  }
  if (existing.active) {
    return existing;
  }

  let timer: number | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error("Service worker activation timed out. Please reload and retry.")),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      window.clearTimeout(timer);
    }
  }
}

export function WicketAlertsToggle({ matchId }: { matchId: string }) {
  const { session } = useAuthContext();
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const vapidQuery = useQuery({
    queryKey: ["notifications", "vapid"],
    queryFn: fetchVapidPublicKey,
    staleTime: 5 * 60_000,
    retry: false,
  });

  useEffect(() => {
    const ok =
      typeof window !== "undefined" &&
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;
    setSupported(ok);
    if (!ok) {
      return;
    }

    let cancelled = false;
    navigator.serviceWorker
      .getRegistration()
      .then((reg) => (reg?.active ? reg.pushManager.getSubscription() : null))
      .then((sub) => {
        if (!cancelled) {
          setSubscribed(Boolean(sub));
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggle = async () => {
    if (updating) {
      return;
    }

    setUpdating(true);
    setError(null);
    try {
      const publicKey = vapidQuery.data?.publicKey;
      if (!vapidQuery.data?.enabled || !publicKey) {
        throw new Error("Push alerts are not configured on the server.");
      }

      const registration = await resolveServiceWorkerRegistration();
      const existing = await registration.pushManager.getSubscription();

      if (existing) {
        await unsubscribePushAlerts(existing.endpoint);
        await existing.unsubscribe();
        setSubscribed(false);
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Notification permission was denied.");
      }

      const created = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });

      const p256dh = arrayBufferToBase64(created.getKey("p256dh"));
      const auth = arrayBufferToBase64(created.getKey("auth"));
      await subscribePushAlerts(
        matchId,
        { endpoint: created.endpoint, keys: { p256dh, auth } },
        session?.token,
      );
      setSubscribed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update wicket alerts.");
    } finally {
      setUpdating(false);
    }
  };

  // Hide cleanly when browser lacks Push API or server VAPID keys are unset.
  if (!supported || !vapidQuery.data?.enabled || !vapidQuery.data.publicKey) {
    return null;
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        aria-pressed={subscribed}
        aria-label={subscribed ? "Disable wicket alerts" : "Enable wicket alerts"}
        disabled={updating}
        onClick={() => void handleToggle()}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
          subscribed
            ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
            : "border-white/15 bg-pitch-800 text-emerald-100/80 hover:border-emerald-400/40"
        } disabled:opacity-50`}
      >
        <span aria-hidden="true">{subscribed ? "●" : "○"}</span>
        {updating ? "Updating…" : subscribed ? "Wicket Alerts On" : "Wicket Alerts"}
      </button>
      {error && (
        <span role="alert" className="max-w-[240px] text-right text-[10px] text-rose-300">
          {error}
        </span>
      )}
    </div>
  );
}
