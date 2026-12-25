import type { IBall } from "../models/Ball";
import type { IMatch } from "../models/Match";
import type {
  FlatBallWsMessage,
  MatchEventEnvelope,
  SerializedBall,
  SerializedMatch,
} from "../types";

export function serializeMatch(match: IMatch): SerializedMatch {
  return {
    matchId: match.matchId,
    title: match.title,
    teams: { a: match.teams.a, b: match.teams.b },
    status: match.status,
    currentCycleId: match.currentCycleId,
    lastSeq: match.lastSeq,
    innings: match.innings,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    target: match.target,
    score: {
      runs: match.score.runs,
      wickets: match.score.wickets,
      legalBalls: match.score.legalBalls,
      oversDisplay: match.score.oversDisplay,
      runRate: match.score.runRate,
    },
    inningsSummaries: (match.inningsSummaries ?? []).map((summary) => ({
      cycleId: summary.cycleId,
      innings: summary.innings,
      highlights: [...summary.highlights],
      createdAt:
        summary.createdAt instanceof Date
          ? summary.createdAt.toISOString()
          : String(summary.createdAt),
    })),
  };
}

export function serializeBall(ball: IBall): SerializedBall {
  return {
    matchId: ball.matchId,
    cycleId: ball.cycleId,
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: {
      type: ball.extras.type,
      runs: ball.extras.runs,
    },
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    scoreSnapshot: {
      runs: ball.scoreSnapshot.runs,
      wickets: ball.scoreSnapshot.wickets,
      legalBalls: ball.scoreSnapshot.legalBalls,
      oversDisplay: ball.scoreSnapshot.oversDisplay,
      runRate: ball.scoreSnapshot.runRate,
    },
    commentary: ball.commentary ?? null,
    timestamp:
      ball.timestamp instanceof Date ? ball.timestamp.toISOString() : String(ball.timestamp),
  };
}

export function flattenBallEvent(
  matchId: string,
  seq: number,
  payload: Record<string, unknown>,
): FlatBallWsMessage {
  const {
    type: _ignoredType,
    seq: _ignoredSeq,
    matchId: _ignoredMatchId,
    ...rest
  } = payload;
  return {
    ...(rest as Omit<SerializedBall, "matchId" | "seq">),
    type: "ball",
    seq,
    matchId,
  };
}

export function formatWsEvent(
  envelope: MatchEventEnvelope,
): FlatBallWsMessage | Record<string, unknown> {
  if (envelope.type === "ball") {
    return flattenBallEvent(envelope.matchId, envelope.seq, envelope.payload);
  }
  const {
    type: _ignoredType,
    seq: _ignoredSeq,
    matchId: _ignoredMatchId,
    ...rest
  } = envelope.payload;
  return {
    type: envelope.type,
    seq: envelope.seq,
    matchId: envelope.matchId,
    ...rest,
  };
}
