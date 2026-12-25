import { Schema, model, type Document, type Model, type Types } from "mongoose";
import type { InningsNumber } from "./Match";

export type PredictionBucket = "0-5" | "6-10" | "11+";
export type PredictionStatus = "pending" | "scored";
export type PredictionPoints = 0 | 3 | 10;

export interface IPrediction {
  matchId: string;
  cycleId: number;
  userId: Types.ObjectId;
  innings: InningsNumber;
  over: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: PredictionPoints;
}

export interface PredictionDocument extends IPrediction, Document {}

const predictionSchema = new Schema<PredictionDocument>(
  {
    matchId: {
      type: String,
      required: true,
      trim: true,
    },
    cycleId: {
      type: Number,
      required: true,
      min: 1,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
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
    bucket: {
      type: String,
      enum: ["0-5", "6-10", "11+"],
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "scored"],
      default: "pending",
      required: true,
    },
    points: {
      type: Number,
      enum: [0, 3, 10],
      default: 0,
      required: true,
    },
  },
  {
    versionKey: false,
  },
);

predictionSchema.index(
  { matchId: 1, cycleId: 1, userId: 1, innings: 1, over: 1 },
  { unique: true },
);

export const Prediction: Model<PredictionDocument> = model<PredictionDocument>(
  "Prediction",
  predictionSchema,
);
