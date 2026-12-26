"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useAuthContext } from "../../context/AuthContext";
import {
  fetchVapidPublicKey,
  subscribePushAlerts,
  unsubscribePushAlerts,
} from "../../lib/api/notifications.api";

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

export function WicketAlertsToggle({ matchId }: { matchId: string }) {
  const { session } = useAuthContext();
  const [supported, setSupported] = useState(false);
  const [subscribed, setSubscribed] = useState(false);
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
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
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

  const toggleMutation = useMutation({
    mutationFn: async () => {
      const publicKey = vapidQuery.data?.publicKey;
      if (!publicKey) {
        throw new Error("Push alerts are not configured");
      }
      const registration = await navigator.serviceWorker.ready;
      const existing = await registration.pushManager.getSubscription();

      if (existing) {
        await unsubscribePushAlerts(existing.endpoint);
        await existing.unsubscribe();
        return false;
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        throw new Error("Notification permission denied");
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
      return true;
    },
    onMutate: () => setError(null),
    onSuccess: (nextSubscribed) => setSubscribed(nextSubscribed),
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Could not update wicket alerts");
    },
  });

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
        disabled={toggleMutation.isPending}
        onClick={() => toggleMutation.mutate()}
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
          subscribed
            ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
            : "border-white/15 bg-pitch-800 text-emerald-100/80 hover:border-emerald-400/40"
        } disabled:opacity-50`}
      >
        <span aria-hidden="true">{subscribed ? "●" : "○"}</span>
        {toggleMutation.isPending
          ? "Updating…"
          : subscribed
            ? "Wicket Alerts On"
            : "Wicket Alerts"}
      </button>
      {error && (
        <span role="alert" className="text-[10px] text-rose-300">
          {error}
        </span>
      )}
    </div>
  );
}
