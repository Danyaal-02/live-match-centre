"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { clearStoredSession, getStoredSession } from "@/lib/auth";
import type { AuthSession } from "@/lib/types";
import { useMatchSocket } from "@/lib/useMatchSocket";
import { AskMatch } from "./AskMatch";
import { BallFeed } from "./BallFeed";
import { Chat } from "./Chat";
import { Leaderboard } from "./Leaderboard";
import { Predictions } from "./Predictions";
import { Scoreboard } from "./Scoreboard";

type MobileTab = "feed" | "predict" | "leaderboard" | "chat" | "ask";

const MOBILE_TABS: ReadonlyArray<{ id: MobileTab; label: string }> = [
  { id: "feed", label: "Feed" },
  { id: "predict", label: "Predict" },
  { id: "leaderboard", label: "Leaders" },
  { id: "chat", label: "Chat" },
  { id: "ask", label: "Ask AI" },
];

export function MatchCentreClient({ matchId }: { matchId: string }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [activeTab, setActiveTab] = useState<MobileTab>("feed");

  useEffect(() => {
    setSession(getStoredSession());
  }, []);

  const socket = useMatchSocket(matchId);

  const handleSignOut = () => {
    clearStoredSession();
    setSession(null);
  };

  return (
    <div className="mx-auto max-w-6xl px-3 pb-12 pt-4 sm:px-6">
      <header className="mb-4 flex items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2 text-white">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500 text-sm font-black text-pitch-950">
            K
          </span>
          <span className="text-base font-extrabold tracking-tight">Krikbuzz Live</span>
        </Link>

        <nav aria-label="Account navigation" className="flex items-center gap-2 text-xs">
          {session ? (
            <>
              <span className="hidden text-emerald-200/80 sm:inline">
                {session.user.name}
                {session.user.role === "admin" && (
                  <span className="ml-1 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                    ADMIN
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={handleSignOut}
                className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-medium text-emerald-100 hover:bg-white/10"
              >
                Sign out
              </button>
            </>
          ) : (
            <Link
              href="/login"
              className="rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-pitch-950 hover:bg-emerald-400"
            >
              Sign in
            </Link>
          )}
        </nav>
      </header>

      <main className="space-y-4">
        {socket.error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200"
          >
            {socket.error}
          </div>
        )}

        {!socket.match ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading match centre">
            <div className="h-44 animate-pulse rounded-2xl bg-white/5" />
            <div className="h-64 animate-pulse rounded-2xl bg-white/5" />
          </div>
        ) : (
          <>
            <Scoreboard
              match={socket.match}
              balls={socket.balls}
              connectionState={socket.connectionState}
              isShowingOfflineCache={socket.isShowingOfflineCache}
              offlineSavedAt={socket.offlineSavedAt}
              session={session}
              onRetry={socket.retryNow}
            />

            {/* Mobile-first tab bar */}
            <div
              role="tablist"
              aria-label="Match centre sections"
              className="grid grid-cols-5 gap-1 rounded-xl border border-white/10 bg-pitch-900 p-1 lg:hidden"
            >
              {MOBILE_TABS.map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.id)}
                    className={`rounded-lg py-2 text-[11px] font-semibold transition ${
                      selected
                        ? "bg-emerald-500 text-pitch-950"
                        : "text-emerald-100/75 hover:bg-white/5"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Mobile single-panel view */}
            <div className="lg:hidden">
              {activeTab === "feed" && (
                <BallFeed balls={socket.balls} isLoading={!socket.match} />
              )}
              {activeTab === "predict" && (
                <Predictions match={socket.match} session={session} />
              )}
              {activeTab === "leaderboard" && (
                <Leaderboard
                  matchId={matchId}
                  liveLeaderboard={socket.liveLeaderboard}
                  leaderboardVersion={socket.leaderboardVersion}
                />
              )}
              {activeTab === "chat" && (
                <Chat
                  matchId={matchId}
                  session={session}
                  messages={socket.chatMessages}
                  onSent={socket.appendLocalChat}
                />
              )}
              {activeTab === "ask" && <AskMatch matchId={matchId} session={session} />}
            </div>

            {/* Desktop multi-column view */}
            <div className="hidden gap-4 lg:grid lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <AskMatch matchId={matchId} session={session} />
                <BallFeed balls={socket.balls} isLoading={!socket.match} />
              </div>
              <div className="space-y-4 lg:col-span-5">
                <Predictions match={socket.match} session={session} />
                <Leaderboard
                  matchId={matchId}
                  liveLeaderboard={socket.liveLeaderboard}
                  leaderboardVersion={socket.leaderboardVersion}
                />
                <Chat
                  matchId={matchId}
                  session={session}
                  messages={socket.chatMessages}
                  onSent={socket.appendLocalChat}
                />
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
