"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { getWsBaseUrl } from "../lib/env";
import { computeBackoffDelay } from "../lib/format";
import { queryKeys } from "../lib/queryKeys";
import { readOfflineSnapshot, writeOfflineSnapshot } from "../lib/storage";
import {
  createInitialMatchSocketState,
  MAX_CHAT_IN_MEMORY,
  reduceMatchWsEvent,
  type MatchSocketDataState,
} from "../lib/wsReducer";
import type {
  BallRecord,
  ChatMessageRecord,
  ConnectionState,
  LeaderboardEntry,
  MatchRecord,
  WsIncomingMessage,
} from "../types";

export interface UseMatchSocketResult {
  match: MatchRecord | null;
  balls: BallRecord[];
  chatMessages: ChatMessageRecord[];
  liveLeaderboard: LeaderboardEntry[] | null;
  leaderboardVersion: number;
  connectionState: ConnectionState;
  isShowingOfflineCache: boolean;
  offlineSavedAt: string | null;
  lastSeq: number;
  error: string | null;
  appendLocalChat: (message: ChatMessageRecord) => void;
  retryNow: () => void;
}

export function useMatchSocket(matchId: string): UseMatchSocketResult {
  const queryClient = useQueryClient();
  const [data, setData] = useState<MatchSocketDataState>(createInitialMatchSocketState);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [isShowingOfflineCache, setIsShowingOfflineCache] = useState(false);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dataRef = useRef<MatchSocketDataState>(data);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const hasConnectedOnceRef = useRef(false);
  const unmountedRef = useRef(false);

  const appendLocalChat = useCallback((message: ChatMessageRecord) => {
    setData((prev) => {
      if (prev.chatMessages.some((m) => m.id === message.id)) {
        return prev;
      }
      const next = {
        ...prev,
        chatMessages: [...prev.chatMessages, message].slice(-MAX_CHAT_IN_MEMORY),
      };
      dataRef.current = next;
      return next;
    });
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const closeCurrentSocket = useCallback((reason: string) => {
    const existing = wsRef.current;
    if (!existing) {
      return;
    }
    wsRef.current = null;
    existing.onopen = null;
    existing.onmessage = null;
    existing.onerror = null;
    existing.onclose = null;
    if (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING) {
      existing.close(1000, reason);
    }
  }, []);

  const connect = useCallback(() => {
    if (unmountedRef.current || typeof window === "undefined") {
      return;
    }

    clearReconnectTimer();
    closeCurrentSocket("Replacing socket");

    if (!navigator.onLine) {
      setConnectionState("offline");
      const cached = readOfflineSnapshot(matchId);
      if (cached && !dataRef.current.match) {
        const next: MatchSocketDataState = {
          ...dataRef.current,
          match: cached.match,
          balls: cached.balls,
          lastSeq: cached.match.lastSeq,
        };
        dataRef.current = next;
        setData(next);
        setIsShowingOfflineCache(true);
        setOfflineSavedAt(cached.savedAt);
      }
      return;
    }

    const isReconnect = hasConnectedOnceRef.current && dataRef.current.lastSeq > 0;
    setConnectionState(hasConnectedOnceRef.current ? "reconnecting" : "connecting");

    const params = new URLSearchParams({ matchId });
    if (isReconnect) {
      params.set("since", String(dataRef.current.lastSeq));
    }

    let socket: WebSocket;
    try {
      socket = new WebSocket(`${getWsBaseUrl()}?${params.toString()}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "WebSocket connection failed");
      setConnectionState("reconnecting");
      reconnectTimerRef.current = window.setTimeout(connect, computeBackoffDelay(attemptRef.current++));
      return;
    }

    wsRef.current = socket;

    socket.onopen = () => {
      if (unmountedRef.current) {
        socket.close(1000, "Client unmounted");
        return;
      }
      hasConnectedOnceRef.current = true;
      attemptRef.current = 0;
      setConnectionState("live");
      setIsShowingOfflineCache(false);
      setError(null);
    };

    socket.onmessage = (event) => {
      let msg: WsIncomingMessage;
      try {
        msg = JSON.parse(String(event.data)) as WsIncomingMessage;
      } catch {
        return;
      }

      const { state: next, persistSnapshot } = reduceMatchWsEvent(dataRef.current, msg);
      dataRef.current = next;
      setData(next);
      if (persistSnapshot && next.match) {
        writeOfflineSnapshot(matchId, next.match, next.balls);
      }

      if (msg.type === "leaderboard") {
        queryClient.setQueryData(queryKeys.leaderboard(matchId, "all"), msg.leaderboard);
        void queryClient.invalidateQueries({ queryKey: queryKeys.leaderboard(matchId, "current") });
      } else if (msg.type === "cycle_reset") {
        queryClient.setQueryData(queryKeys.balls(matchId, 0), next.balls);
        void queryClient.invalidateQueries({ queryKey: queryKeys.leaderboard(matchId, "current") });
      } else if (msg.type === "ball" || msg.type === "commentary") {
        queryClient.setQueryData(queryKeys.balls(matchId, 0), next.balls);
      }
    };

    socket.onerror = () => {
      if (!unmountedRef.current) {
        setError("Live stream interrupted — retrying…");
      }
    };

    socket.onclose = (event) => {
      if (wsRef.current === socket) {
        wsRef.current = null;
      }
      if (unmountedRef.current) {
        return;
      }
      if (event.code === 1008) {
        setError(event.reason || "Match stream rejected");
        setConnectionState("offline");
        return;
      }
      if (!navigator.onLine) {
        setConnectionState("offline");
        setIsShowingOfflineCache(Boolean(dataRef.current.match));
        return;
      }
      setConnectionState("reconnecting");
      reconnectTimerRef.current = window.setTimeout(connect, computeBackoffDelay(attemptRef.current++));
    };
  }, [clearReconnectTimer, closeCurrentSocket, matchId, queryClient]);

  const retryNow = useCallback(() => {
    attemptRef.current = 0;
    connect();
  }, [connect]);

  useEffect(() => {
    unmountedRef.current = false;
    hasConnectedOnceRef.current = false;
    attemptRef.current = 0;

    const cached = readOfflineSnapshot(matchId);
    if (cached) {
      const hydrated: MatchSocketDataState = {
        ...createInitialMatchSocketState(),
        match: cached.match,
        balls: cached.balls,
        lastSeq: cached.match.lastSeq,
      };
      dataRef.current = hydrated;
      setData(hydrated);
      setOfflineSavedAt(cached.savedAt);
      if (!navigator.onLine) {
        setIsShowingOfflineCache(true);
      }
    }

    connect();

    const onOnline = () => {
      attemptRef.current = 0;
      connect();
    };
    const onOffline = () => {
      clearReconnectTimer();
      closeCurrentSocket("Client offline");
      setConnectionState("offline");
      if (dataRef.current.match) {
        setIsShowingOfflineCache(true);
      }
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      unmountedRef.current = true;
      clearReconnectTimer();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      closeCurrentSocket("Component unmounted");
    };
  }, [clearReconnectTimer, closeCurrentSocket, connect, matchId]);

  return {
    ...data,
    connectionState,
    isShowingOfflineCache,
    offlineSavedAt,
    error,
    appendLocalChat,
    retryNow,
  };
}
