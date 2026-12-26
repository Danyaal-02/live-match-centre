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
              onRetry={socket.retryNow}
            />

            <Tabs
              tabs={MOBILE_TABS}
              active={activeTab}
              onChange={setActiveTab}
              ariaLabel="Match centre sections"
              className="lg:hidden"
            />

            <div className="lg:grid lg:grid-cols-12 lg:gap-4">
              <div className="contents lg:col-span-7 lg:block lg:space-y-4">
                <div className={activeTab === "ask" ? "block" : "hidden lg:block"}>
                  <AskMatchPanel matchId={matchId} />
                </div>
                <div className={activeTab === "feed" ? "block" : "hidden lg:block"}>
                  <BallFeed balls={socket.balls} isLoading={!socket.match} />
                </div>
              </div>
              <div className="contents lg:col-span-5 lg:block lg:space-y-4">
                <div className={activeTab === "predict" ? "block" : "hidden lg:block"}>
                  <PredictionPanel match={socket.match} />
                </div>
                <div className={activeTab === "leaderboard" ? "block" : "hidden lg:block"}>
                  <Leaderboard matchId={matchId} />
                </div>
                <div className={activeTab === "chat" ? "block" : "hidden lg:block"}>
                  <ChatPanel
                    matchId={matchId}
                    messages={socket.chatMessages}
                    onSent={socket.appendLocalChat}
                  />
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
