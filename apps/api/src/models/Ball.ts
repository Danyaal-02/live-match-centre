import { Schema, model, type Document, type Model } from "mongoose";
import { scoreSnapshotSchema, type InningsNumber, type ScoreSnapshot } from "./Match";

export type ExtrasType = "none" | "wide" | "noball" | "bye" | "legbye";
export type WicketType = "bowled" | "caught" | "lbw" | "run_out" | "stumped";

export interface IBall {
  matchId: string;
  cycleId: number;
  seq: number;
  innings: InningsNumber;
  over: number;
  ballInOver: number | null;
  batter: string;
  bowler: string;
  runsOffBat: number;
  extras: {
    type: ExtrasType;
    runs: number;
  };
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  scoreSnapshot: ScoreSnapshot;
  commentary: string | null;
  timestamp: Date;
}

export interface BallDocument extends IBall, Document {}

const ballSchema = new Schema<BallDocument>(
  {
    matchId: {
      type: String,
      required: true,
      index: true,
      trim: true,
    },
    cycleId: {
      type: Number,
      required: true,
      index: true,
      min: 1,
    },
    seq: {
      type: Number,
      required: true,
      min: 1,
    },
    innings: {
      type: Number,
      enum: [1, 2],
      required: true,
    },
    over: {
      type: Number,
      required: true,
      min: 1,
    },
    ballInOver: {
      type: Number,
      default: null,
      min: 1,
      max: 6,
    },
    batter: {
      type: String,
      required: true,
      trim: true,
    },
    bowler: {
      type: String,
      required: true,
      trim: true,
    },
    runsOffBat: {
      type: Number,
      required: true,
      min: 0,
    },
    extras: {
      type: new Schema(
        {
          type: {
            type: String,
            enum: ["none", "wide", "noball", "bye", "legbye"],
            required: true,
            default: "none",
          },
          runs: {
            type: Number,
            required: true,
            default: 0,
            min: 0,
          },
        },
        { _id: false },
      ),
      required: true,
    },
    totalRuns: {
      type: Number,
      required: true,
      min: 0,
    },
    isLegal: {
      type: Boolean,
      required: true,
    },
    isWicket: {
      type: Boolean,
      required: true,
      default: false,
    },
    wicketType: {
      type: String,
      enum: ["bowled", "caught", "lbw", "run_out", "stumped", null],
      default: null,
    },
    scoreSnapshot: {
      type: scoreSnapshotSchema,
      required: true,
    },
    commentary: {
      type: String,
      default: null,
    },
    timestamp: {
      type: Date,
      required: true,
      default: Date.now,
    },
  },
  {
    versionKey: false,
  },
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

export const Ball: Model<BallDocument> = model<BallDocument>("Ball", ballSchema);
