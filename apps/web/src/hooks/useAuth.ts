"use client";

import { useCallback, useEffect, useState } from "react";
import { clearStoredSession, getStoredSession, setStoredSession } from "../lib/storage";
import type { AuthSession } from "../types";

export function useAuth() {
  const [session, setSession] = useState<AuthSession | null>(null);

  useEffect(() => {
    setSession(getStoredSession());
  }, []);

  const signIn = useCallback((nextSession: AuthSession) => {
    setStoredSession(nextSession);
    setSession(nextSession);
  }, []);

  const signOut = useCallback(() => {
    clearStoredSession();
    setSession(null);
  }, []);

  return { session, signIn, signOut };
}
