"use client";

import { useState } from "react";
import { useAuth } from "../../hooks/useAuth";
import { useMatchSocket } from "../../hooks/useMatchSocket";
import { AskMatchPanel } from "../ask/AskMatchPanel";
import { ChatPanel } from "../chat/ChatPanel";
import { Header } from "../layout/Header";
import { Leaderboard } from "../predictions/Leaderboard";
import { PredictionPanel } from "../predictions/PredictionPanel";
import { Skeleton } from "../ui/Skeleton";
import { Tabs, type TabOption } from "../ui/Tabs";
import { BallFeed } from "./BallFeed";
import { Scoreboard } from "./Scoreboard";

type MobileTab = "feed" | "predict" | "leaderboard" | "chat" | "ask";

const MOBILE_TABS: ReadonlyArray<TabOption<MobileTab>> = [
  { id: "feed", label: "Feed" },
  { id: "predict", label: "Predict" },
  { id: "leaderboard", label: "Leaders" },
  { id: "chat", label: "Chat" },
  { id: "ask", label: "Ask AI" },
];

export function MatchCentreClient({ matchId }: { matchId: string }) {
  const { session, signOut } = useAuth();
  const [activeTab, setActiveTab] = useState<MobileTab>("feed");
  const socket = useMatchSocket(matchId);

  return (
    <div className="mx-auto max-w-6xl px-3 pb-12 pt-4 sm:px-6">
      <Header session={session} onSignOut={signOut} showAdminBadge compact />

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
            <Skeleton className="h-44 rounded-2xl" />
            <Skeleton className="h-64 rounded-2xl" />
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

            <Tabs
              tabs={MOBILE_TABS}
              active={activeTab}
              onChange={setActiveTab}
              ariaLabel="Match centre sections"
              className="lg:hidden"
            />

            <div className="lg:hidden">
              {activeTab === "feed" && (
                <BallFeed balls={socket.balls} isLoading={!socket.match} />
              )}
              {activeTab === "predict" && (
                <PredictionPanel match={socket.match} session={session} />
              )}
              {activeTab === "leaderboard" && (
                <Leaderboard
                  matchId={matchId}
                  liveLeaderboard={socket.liveLeaderboard}
                  leaderboardVersion={socket.leaderboardVersion}
                />
              )}
              {activeTab === "chat" && (
                <ChatPanel
                  matchId={matchId}
                  session={session}
                  messages={socket.chatMessages}
                  onSent={socket.appendLocalChat}
                />
              )}
              {activeTab === "ask" && <AskMatchPanel matchId={matchId} session={session} />}
            </div>

            <div className="hidden gap-4 lg:grid lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-7">
                <AskMatchPanel matchId={matchId} session={session} />
                <BallFeed balls={socket.balls} isLoading={!socket.match} />
              </div>
              <div className="space-y-4 lg:col-span-5">
                <PredictionPanel match={socket.match} session={session} />
                <Leaderboard
                  matchId={matchId}
                  liveLeaderboard={socket.liveLeaderboard}
                  leaderboardVersion={socket.leaderboardVersion}
                />
                <ChatPanel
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
