import { Schema, model, type Document, type Model } from "mongoose";

export type MatchStatus = "live" | "innings_break" | "completed";
export type InningsNumber = 1 | 2;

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
  createdAt: Date;
}

export interface IMatch {
  matchId: string;
  title: string;
  teams: {
    a: string;
    b: string;
  };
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

export interface MatchDocument extends IMatch, Document {}

export const scoreSnapshotSchema = new Schema<ScoreSnapshot>(
  {
    runs: { type: Number, required: true, default: 0, min: 0 },
    wickets: { type: Number, required: true, default: 0, min: 0, max: 10 },
    legalBalls: { type: Number, required: true, default: 0, min: 0 },
    oversDisplay: { type: String, required: true, default: "0.0" },
    runRate: { type: Number, required: true, default: 0, min: 0 },
  },
  { _id: false },
);

const inningsSummarySchema = new Schema<InningsSummary>(
  {
    cycleId: { type: Number, required: true, min: 1 },
    innings: { type: Number, enum: [1, 2], required: true },
    highlights: { type: [String], required: true, default: [] },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { _id: false },
);

const matchSchema = new Schema<MatchDocument>(
  {
    matchId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    teams: {
      a: { type: String, required: true, trim: true },
      b: { type: String, required: true, trim: true },
    },
    status: {
      type: String,
      enum: ["live", "innings_break", "completed"],
      default: "live",
      required: true,
    },
    currentCycleId: {
      type: Number,
      default: 1,
      min: 1,
      required: true,
    },
    lastSeq: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    innings: {
      type: Number,
      enum: [1, 2],
      default: 1,
      required: true,
    },
    battingTeam: {
      type: String,
      required: true,
      trim: true,
    },
    bowlingTeam: {
      type: String,
      required: true,
      trim: true,
    },
    target: {
      type: Number,
      default: null,
    },
    score: {
      type: scoreSnapshotSchema,
      required: true,
      default: () => ({
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        oversDisplay: "0.0",
        runRate: 0,
      }),
    },
    inningsSummaries: {
      type: [inningsSummarySchema],
      default: [],
      required: true,
    },
  },
  {
    versionKey: false,
  },
);

export const Match: Model<MatchDocument> = model<MatchDocument>("Match", matchSchema);
