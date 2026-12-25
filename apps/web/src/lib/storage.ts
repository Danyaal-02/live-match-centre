import type { AuthSession, BallRecord, MatchRecord, OfflineSnapshot } from "../types";

const AUTH_STORAGE_KEY = "krikbuzz:auth";

function offlineKey(matchId: string): string {
  return `krikbuzz:offline:${matchId}`;
}

function seqKey(matchId: string): string {
  return `krikbuzz:seq:${matchId}`;
}

export function getStoredSession(): AuthSession | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      typeof parsed.token === "string" &&
      parsed.token.length > 0 &&
      parsed.user &&
      typeof parsed.user.id === "string" &&
      typeof parsed.user.email === "string"
    ) {
      return parsed as AuthSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function setStoredSession(session: AuthSession): void {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
}

export function clearStoredSession(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.localStorage.removeItem(AUTH_STORAGE_KEY);
}

export function readOfflineSnapshot(matchId: string): OfflineSnapshot | null {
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

export function writeOfflineSnapshot(
  matchId: string,
  match: MatchRecord,
  balls: BallRecord[],
): void {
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

export function getLastStoredSeq(matchId: string): number {
  if (typeof window === "undefined") {
    return 0;
  }
  try {
    const raw = window.localStorage.getItem(seqKey(matchId));
    const parsed = raw ? Number(raw) : 0;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}
