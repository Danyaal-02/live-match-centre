export type UserRole = "fan" | "admin";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
}

export type MatchStatus = "live" | "innings_break" | "completed";
export type InningsNumber = 1 | 2;
export type ExtrasType = "none" | "wide" | "noball" | "bye" | "legbye";
export type WicketType = "bowled" | "caught" | "lbw" | "run_out" | "stumped";
export type PredictionBucket = "0-5" | "6-10" | "11+";

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
  runRate: number;
}

export interface InningsSummary {
  cycleId: number;
  innings: InningsNumber;
  highlights: string[];
  createdAt: string;
}

export interface MatchRecord {
  matchId: string;
  title: string;
  teams: { a: string; b: string };
  status: MatchStatus;
  currentCycleId: number;
  lastSeq: number;
  innings: InningsNumber;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  score: ScoreSnapshot;
  inningsSummaries: InningsSummary[];
}

export interface BallRecord {
  matchId: string;
  cycleId: number;
  seq: number;
  innings: InningsNumber;
  over: number;
  ballInOver: number | null;
  batter: string;
  bowler: string;
  runsOffBat: number;
  extras: { type: ExtrasType; runs: number };
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  scoreSnapshot: ScoreSnapshot;
  commentary: string | null;
  timestamp: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycleId: number;
  userId: string;
  innings: InningsNumber;
  over: number;
  bucket: PredictionBucket;
  status: "pending" | "scored";
  points: 0 | 3 | 10;
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  points: number;
  exactHits: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface OfflineSnapshot {
  match: MatchRecord;
  balls: BallRecord[];
  savedAt: string;
}

export type ConnectionState = "connecting" | "live" | "reconnecting" | "offline";

export interface WsSnapshotMessage {
  type: "snapshot";
  match: MatchRecord;
}

export interface WsBallMessage extends BallRecord {
  type: "ball";
}

export interface WsCommentaryMessage {
  type: "commentary";
  seq: number;
  matchId: string;
  text: string;
}

export interface WsChatMessage extends ChatMessageRecord {
  type: "chat";
  seq: number;
}

export interface WsLeaderboardMessage {
  type: "leaderboard";
  seq: number;
  matchId: string;
  cycleId: number;
  innings: InningsNumber;
  over: number;
  overRuns: number;
  actualBucket: PredictionBucket;
  scoredCount: number;
  leaderboard: LeaderboardEntry[];
}

export interface WsInningsSummaryMessage extends InningsSummary {
  type: "innings_summary";
  seq: number;
  matchId: string;
}

export interface WsCycleResetMessage {
  type: "cycle_reset";
  seq: number;
  matchId: string;
  cycleId: number;
  match: MatchRecord;
}

export type WsIncomingMessage =
  | WsSnapshotMessage
  | WsBallMessage
  | WsCommentaryMessage
  | WsChatMessage
  | WsLeaderboardMessage
  | WsInningsSummaryMessage
  | WsCycleResetMessage;
