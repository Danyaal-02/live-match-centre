import type {
  BallRecord,
  ChatMessageRecord,
  LeaderboardEntry,
  MatchRecord,
  WsIncomingMessage,
} from "../types";

export const MAX_BALLS_IN_MEMORY = 120;
export const MAX_CHAT_IN_MEMORY = 80;

export interface MatchSocketDataState {
  match: MatchRecord | null;
  balls: BallRecord[];
  chatMessages: ChatMessageRecord[];
  liveLeaderboard: LeaderboardEntry[] | null;
  leaderboardVersion: number;
  lastSeq: number;
}

export interface ReduceWsEventResult {
  state: MatchSocketDataState;
  persistSnapshot: boolean;
}

export function createInitialMatchSocketState(): MatchSocketDataState {
  return {
    match: null,
    balls: [],
    chatMessages: [],
    liveLeaderboard: null,
    leaderboardVersion: 0,
    lastSeq: 0,
  };
}

export function reduceMatchWsEvent(
  state: MatchSocketDataState,
  msg: WsIncomingMessage,
): ReduceWsEventResult {
  if (msg.type === "snapshot") {
    return {
      state: {
        ...state,
        match: msg.match,
        balls: [],
        lastSeq: msg.match.lastSeq,
      },
      persistSnapshot: true,
    };
  }

  if (msg.type === "ball") {
    const { type: _type, ...ball } = msg;
    const nextLastSeq = Math.max(state.lastSeq, ball.seq);
    if (state.balls.some((b) => b.seq === ball.seq)) {
      return {
        state: nextLastSeq === state.lastSeq ? state : { ...state, lastSeq: nextLastSeq },
        persistSnapshot: false,
      };
    }

    const nextBalls = [...state.balls, ball]
      .sort((a, b) => a.seq - b.seq)
      .slice(-MAX_BALLS_IN_MEMORY);

    const nextMatch: MatchRecord | null = state.match
      ? {
          ...state.match,
          lastSeq: Math.max(state.match.lastSeq, ball.seq),
          currentCycleId: ball.cycleId,
          innings: ball.innings,
          score: ball.scoreSnapshot,
        }
      : null;

    return {
      state: {
        ...state,
        match: nextMatch,
        balls: nextBalls,
        lastSeq: nextLastSeq,
      },
      persistSnapshot: nextMatch !== null,
    };
  }

  if (msg.type === "commentary") {
    const nextBalls = state.balls.map((ball) =>
      ball.seq === msg.seq ? { ...ball, commentary: msg.text } : ball,
    );
    return {
      state: { ...state, balls: nextBalls },
      persistSnapshot: state.match !== null,
    };
  }

  if (msg.type === "chat") {
    if (state.chatMessages.some((m) => m.id === msg.id)) {
      return { state, persistSnapshot: false };
    }
    const nextChat = [
      ...state.chatMessages,
      {
        id: msg.id,
        matchId: msg.matchId,
        userId: msg.userId,
        userName: msg.userName,
        text: msg.text,
        createdAt: msg.createdAt,
      },
    ].slice(-MAX_CHAT_IN_MEMORY);
    return {
      state: { ...state, chatMessages: nextChat },
      persistSnapshot: false,
    };
  }

  if (msg.type === "leaderboard") {
    return {
      state: {
        ...state,
        liveLeaderboard: msg.leaderboard,
        leaderboardVersion: state.leaderboardVersion + 1,
      },
      persistSnapshot: false,
    };
  }

  if (msg.type === "innings_summary") {
    if (!state.match) {
      return { state, persistSnapshot: false };
    }
    const exists = state.match.inningsSummaries.some(
      (s) => s.cycleId === msg.cycleId && s.innings === msg.innings,
    );
    if (exists) {
      return { state, persistSnapshot: false };
    }
    const nextMatch: MatchRecord = {
      ...state.match,
      inningsSummaries: [
        ...state.match.inningsSummaries,
        {
          cycleId: msg.cycleId,
          innings: msg.innings,
          highlights: msg.highlights,
          createdAt: msg.createdAt,
        },
      ],
    };
    return {
      state: { ...state, match: nextMatch },
      persistSnapshot: true,
    };
  }

  if (msg.type === "cycle_reset") {
    return {
      state: {
        ...state,
        match: msg.match,
        balls: [],
        lastSeq: Math.max(state.lastSeq, msg.seq),
      },
      persistSnapshot: true,
    };
  }

  return { state, persistSnapshot: false };
}
