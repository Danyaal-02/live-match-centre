"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getWsBaseUrl } from "./config";
import type {
  BallRecord,
  ChatMessageRecord,
  ConnectionState,
  LeaderboardEntry,
  MatchRecord,
  WsIncomingMessage,
} from "./types";

const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 15_000;
const MAX_BALLS_IN_MEMORY = 120;
const MAX_CHAT_IN_MEMORY = 80;

interface OfflineSnapshot {
  match: MatchRecord;
  balls: BallRecord[];
  savedAt: string;
}

function offlineKey(matchId: string): string {
  return `krikbuzz:offline:${matchId}`;
}

function seqKey(matchId: string): string {
  return `krikbuzz:seq:${matchId}`;
}

function readOfflineSnapshot(matchId: string): OfflineSnapshot | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(offlineKey(matchId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineSnapshot>;
    if (parsed.match && Array.isArray(parsed.balls) && typeof parsed.savedAt === "string") {
      return parsed as OfflineSnapshot;
    }
    return null;
  } catch {
    return null;
  }
}

function writeOfflineSnapshot(matchId: string, match: MatchRecord, balls: BallRecord[]): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    const payload: OfflineSnapshot = {
      match,
      balls: balls.slice(-40),
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(offlineKey(matchId), JSON.stringify(payload));
    window.localStorage.setItem(seqKey(matchId), String(match.lastSeq));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

function computeBackoffDelay(attempt: number): number {
  const capped = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.min(attempt, 8));
  const jitter = 0.5 + Math.random() * 0.5;
  return Math.round(capped * jitter);
}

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
  const [match, setMatch] = useState<MatchRecord | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [liveLeaderboard, setLiveLeaderboard] = useState<LeaderboardEntry[] | null>(null);
  const [leaderboardVersion, setLeaderboardVersion] = useState(0);
  const [connectionState, setConnectionState] = useState<ConnectionState>("connecting");
  const [isShowingOfflineCache, setIsShowingOfflineCache] = useState(false);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [lastSeq, setLastSeq] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const attemptRef = useRef(0);
  const lastSeqRef = useRef(0);
  const hasConnectedOnceRef = useRef(false);
  const unmountedRef = useRef(false);
  const matchRef = useRef<MatchRecord | null>(null);
  const ballsRef = useRef<BallRecord[]>([]);

  const persist = useCallback(
    (nextMatch: MatchRecord | null, nextBalls: BallRecord[]) => {
      if (nextMatch) {
        writeOfflineSnapshot(matchId, nextMatch, nextBalls);
      }
    },
    [matchId],
  );

  const appendLocalChat = useCallback((message: ChatMessageRecord) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === message.id)) {
        return prev;
      }
      return [...prev, message].slice(-MAX_CHAT_IN_MEMORY);
    });
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const connect = useCallback(() => {
    if (unmountedRef.current || typeof window === "undefined") {
      return;
    }

    clearReconnectTimer();

    if (!navigator.onLine) {
      setConnectionState("offline");
      const cached = readOfflineSnapshot(matchId);
      if (cached && !matchRef.current) {
        matchRef.current = cached.match;
        ballsRef.current = cached.balls;
        setMatch(cached.match);
        setBalls(cached.balls);
        setIsShowingOfflineCache(true);
        setOfflineSavedAt(cached.savedAt);
      }
      return;
    }

    const isReconnect = hasConnectedOnceRef.current && lastSeqRef.current > 0;
    setConnectionState(hasConnectedOnceRef.current ? "reconnecting" : "connecting");

    const params = new URLSearchParams({ matchId });
    if (isReconnect) {
      params.set("since", String(lastSeqRef.current));
    }

    const url = `${getWsBaseUrl()}?${params.toString()}`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "WebSocket connection failed");
      setConnectionState("reconnecting");
      const delay = computeBackoffDelay(attemptRef.current++);
      reconnectTimerRef.current = window.setTimeout(connect, delay);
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

      if (msg.type === "snapshot") {
        matchRef.current = msg.match;
        ballsRef.current = [];
        lastSeqRef.current = msg.match.lastSeq;
        setMatch(msg.match);
        setBalls([]);
        setLastSeq(msg.match.lastSeq);
        persist(msg.match, []);
        return;
      }

      if (msg.type === "ball") {
        const { type: _type, ...ball } = msg;
        if (ball.seq > lastSeqRef.current) {
          lastSeqRef.current = ball.seq;
          setLastSeq(ball.seq);
        }

        const prevBalls = ballsRef.current;
        if (prevBalls.some((b) => b.seq === ball.seq)) {
          return;
        }
        const nextBalls = [...prevBalls, ball]
          .sort((a, b) => a.seq - b.seq)
          .slice(-MAX_BALLS_IN_MEMORY);
        ballsRef.current = nextBalls;
        setBalls(nextBalls);

        if (matchRef.current) {
          const updatedMatch: MatchRecord = {
            ...matchRef.current,
            lastSeq: Math.max(matchRef.current.lastSeq, ball.seq),
            currentCycleId: ball.cycleId,
            innings: ball.innings,
            score: ball.scoreSnapshot,
          };
          matchRef.current = updatedMatch;
          setMatch(updatedMatch);
          persist(updatedMatch, nextBalls);
        }
        return;
      }

      if (msg.type === "commentary") {
        const nextBalls = ballsRef.current.map((ball) =>
          ball.seq === msg.seq ? { ...ball, commentary: msg.text } : ball,
        );
        ballsRef.current = nextBalls;
        setBalls(nextBalls);
        persist(matchRef.current, nextBalls);
        return;
      }

      if (msg.type === "chat") {
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) {
            return prev;
          }
          return [
            ...prev,
            {
              id: msg.id,
              matchId: msg.matchId,
              userId: msg.userId,
              userName: msg.userName,
              text: msg.text,
              createdAt: msg.createdAt,
            },
          ].slice(-MAX_CHAT_IN_MEMORY);
        });
        return;
      }

      if (msg.type === "leaderboard") {
        setLiveLeaderboard(msg.leaderboard);
        setLeaderboardVersion((v) => v + 1);
        return;
      }

      if (msg.type === "innings_summary") {
        if (matchRef.current) {
          const existing = matchRef.current.inningsSummaries.some(
            (s) => s.cycleId === msg.cycleId && s.innings === msg.innings,
          );
          if (!existing) {
            const updatedMatch: MatchRecord = {
              ...matchRef.current,
              inningsSummaries: [
                ...matchRef.current.inningsSummaries,
                {
                  cycleId: msg.cycleId,
                  innings: msg.innings,
                  highlights: msg.highlights,
                  createdAt: msg.createdAt,
                },
              ],
            };
            matchRef.current = updatedMatch;
            setMatch(updatedMatch);
            persist(updatedMatch, ballsRef.current);
          }
        }
        return;
      }

      if (msg.type === "cycle_reset") {
        if (msg.seq > lastSeqRef.current) {
          lastSeqRef.current = msg.seq;
          setLastSeq(msg.seq);
        }
        matchRef.current = msg.match;
        ballsRef.current = [];
        setMatch(msg.match);
        setBalls([]);
        persist(msg.match, []);
      }
    };

    socket.onerror = () => {
      if (!unmountedRef.current) {
        setError("Live stream interrupted — retrying…");
      }
    };

    socket.onclose = (event) => {
      wsRef.current = null;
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
        setIsShowingOfflineCache(Boolean(matchRef.current));
        return;
      }
      setConnectionState("reconnecting");
      const delay = computeBackoffDelay(attemptRef.current++);
      reconnectTimerRef.current = window.setTimeout(connect, delay);
    };
  }, [clearReconnectTimer, matchId, persist]);

  const retryNow = useCallback(() => {
    attemptRef.current = 0;
    wsRef.current?.close();
    connect();
  }, [connect]);

  useEffect(() => {
    unmountedRef.current = false;
    hasConnectedOnceRef.current = false;
    attemptRef.current = 0;

    // Hydrate offline snapshot immediately so offline reloads still show the last scorecard.
    const cached = readOfflineSnapshot(matchId);
    if (cached) {
      matchRef.current = cached.match;
      ballsRef.current = cached.balls;
      lastSeqRef.current = cached.match.lastSeq;
      setMatch(cached.match);
      setBalls(cached.balls);
      setLastSeq(cached.match.lastSeq);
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
      setConnectionState("offline");
      if (matchRef.current) {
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
      wsRef.current?.close(1000, "Component unmounted");
      wsRef.current = null;
    };
  }, [clearReconnectTimer, connect, matchId]);

  return {
    match,
    balls,
    chatMessages,
    liveLeaderboard,
    leaderboardVersion,
    connectionState,
    isShowingOfflineCache,
    offlineSavedAt,
    lastSeq,
    error,
    appendLocalChat,
    retryNow,
  };
}
