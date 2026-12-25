import { getEnv } from "../../config/env";
import { getLogger } from "../../config/logger";
import type { ExtrasType, IBall, WicketType } from "../../models/Ball";
import type { IMatch, InningsNumber } from "../../models/Match";
import { ballRepository } from "../../repositories/ball.repo";
import { matchRepository } from "../../repositories/match.repo";
import type { DeliveryInput, MatchEventEnvelope, SerializedBall, SerializedMatch } from "../../types";
import { computeDeliveryOutcome, createEmptyScore } from "../../utils/cricketMath";
import { randomId } from "../../utils/crypto";
import { AppError } from "../../utils/errors";
import { serializeBall, serializeMatch } from "../../ws/serializer";
import {
  CommentaryQueue,
  InningsSummaryService,
  type CommentaryScheduler,
  type InningsSummaryHandler,
} from "../ai";
import { PredictionService, type OverScorer } from "../prediction.service";
import { publishMatchEvent } from "../pubsub.service";
import { getLineup } from "./rosters";

const WICKET_TYPES: readonly WicketType[] = ["bowled", "caught", "lbw", "run_out", "stumped"];

export function generateRandomDelivery(rng: () => number = Math.random): DeliveryInput {
  const roll = rng();

  if (roll < 0.06) {
    return {
      runsOffBat: 0,
      extras: { type: "wide", runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.09) {
    const batRuns = rng() < 0.5 ? 0 : rng() < 0.75 ? 1 : 4;
    return {
      runsOffBat: batRuns,
      extras: { type: "noball", runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.12) {
    const extraType: ExtrasType = rng() < 0.5 ? "bye" : "legbye";
    return {
      runsOffBat: 0,
      extras: { type: extraType, runs: 1 },
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.18) {
    const wicketIdx = Math.min(WICKET_TYPES.length - 1, Math.floor(rng() * WICKET_TYPES.length));
    const wicketType = WICKET_TYPES[wicketIdx] ?? "caught";
    return {
      runsOffBat: 0,
      extras: { type: "none", runs: 0 },
      isWicket: true,
      wicketType,
    };
  }
  if (roll < 0.42) {
    return { runsOffBat: 0, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.72) {
    return { runsOffBat: 1, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.82) {
    return { runsOffBat: 2, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.84) {
    return { runsOffBat: 3, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  if (roll < 0.95) {
    return { runsOffBat: 4, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
  }
  return { runsOffBat: 6, extras: { type: "none", runs: 0 }, isWicket: false, wicketType: null };
}

export interface BallEngineStore {
  incrementLastSeq(matchId: string): Promise<IMatch | null>;
  createBall(ball: IBall): Promise<IBall>;
  updateMatch(matchId: string, update: Partial<IMatch>): Promise<IMatch | null>;
}

export interface BallEnginePublisher {
  publish(envelope: Omit<MatchEventEnvelope, "publishedAt">): Promise<number>;
}

export class MongooseBallEngineStore implements BallEngineStore {
  incrementLastSeq(matchId: string): Promise<IMatch | null> {
    return matchRepository.incrementLastSeq(matchId);
  }

  createBall(ball: IBall): Promise<IBall> {
    return ballRepository.create(ball);
  }

  updateMatch(matchId: string, update: Partial<IMatch>): Promise<IMatch | null> {
    return matchRepository.updateByMatchId(matchId, update);
  }
}

export class RedisEventPublisher implements BallEnginePublisher {
  publish(envelope: Omit<MatchEventEnvelope, "publishedAt">): Promise<number> {
    return publishMatchEvent(envelope);
  }
}

export interface AdvanceBallResult {
  ball: SerializedBall;
  match: SerializedMatch;
  inningsEnded: boolean;
  cycleReset: boolean;
}

export interface BallEngineOptions {
  store?: BallEngineStore;
  publisher?: BallEnginePublisher;
  overScorer?: OverScorer;
  commentaryScheduler?: CommentaryScheduler;
  inningsSummaryHandler?: InningsSummaryHandler;
  oversPerInnings?: number;
  rng?: () => number;
}

export class BallEngine {
  private readonly store: BallEngineStore;
  private readonly publisher: BallEnginePublisher;
  private readonly overScorer: OverScorer;
  private readonly commentaryScheduler: CommentaryScheduler;
  private readonly inningsSummaryHandler: InningsSummaryHandler;
  private readonly oversPerInnings: number;
  private readonly rng: () => number;
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(options: BallEngineOptions = {}) {
    this.store = options.store ?? new MongooseBallEngineStore();
    this.publisher = options.publisher ?? new RedisEventPublisher();
    this.overScorer = options.overScorer ?? new PredictionService();
    this.commentaryScheduler = options.commentaryScheduler ?? new CommentaryQueue();
    this.inningsSummaryHandler = options.inningsSummaryHandler ?? new InningsSummaryService();
    this.oversPerInnings = options.oversPerInnings ?? getEnv().SIMULATOR_OVERS_PER_INNINGS;
    this.rng = options.rng ?? Math.random;
  }

  getCommentaryScheduler(): CommentaryScheduler {
    return this.commentaryScheduler;
  }

  async advanceBall(
    matchId: string,
    overrideDelivery?: DeliveryInput,
    correlationId?: string,
  ): Promise<AdvanceBallResult> {
    const previous = this.queues.get(matchId) ?? Promise.resolve();
    const task = previous.catch(() => undefined).then(() =>
      this.processNextBall(matchId, overrideDelivery, correlationId),
    );
    this.queues.set(matchId, task);

    try {
      return await task;
    } finally {
      if (this.queues.get(matchId) === task) {
        this.queues.delete(matchId);
      }
    }
  }

  private async processNextBall(
    matchId: string,
    overrideDelivery?: DeliveryInput,
    correlationId?: string,
  ): Promise<AdvanceBallResult> {
    const logger = getLogger();
    const tickId = correlationId ?? randomId();

    const matchAfterSeq = await this.store.incrementLastSeq(matchId);
    if (!matchAfterSeq) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const seq = matchAfterSeq.lastSeq;
    const cycleId = matchAfterSeq.currentCycleId;
    const innings = matchAfterSeq.innings;
    const prevScore = matchAfterSeq.score;

    const delivery = overrideDelivery ?? generateRandomDelivery(this.rng);
    const outcome = computeDeliveryOutcome(prevScore, delivery);

    const battingLineup = getLineup(matchAfterSeq.battingTeam);
    const bowlingLineup = getLineup(matchAfterSeq.bowlingTeam);
    const batterIdx = Math.min(battingLineup.batters.length - 1, prevScore.wickets);
    const bowlerIdx = (outcome.over - 1) % bowlingLineup.bowlers.length;

    const ballDoc: IBall = {
      matchId,
      cycleId,
      seq,
      innings,
      over: outcome.over,
      ballInOver: outcome.ballInOver,
      batter: battingLineup.batters[batterIdx] ?? "Batter",
      bowler: bowlingLineup.bowlers[bowlerIdx] ?? "Bowler",
      runsOffBat: delivery.runsOffBat,
      extras: {
        type: delivery.extras.type,
        runs: delivery.extras.runs,
      },
      totalRuns: outcome.totalRuns,
      isLegal: outcome.isLegal,
      isWicket: delivery.isWicket,
      wicketType: delivery.isWicket ? delivery.wicketType : null,
      scoreSnapshot: outcome.scoreSnapshot,
      commentary: null,
      timestamp: new Date(),
    };

    const persistedBall = await this.store.createBall(ballDoc);

    const maxLegalBalls = this.oversPerInnings * 6;
    const allOut = outcome.scoreSnapshot.wickets >= 10;
    const oversComplete = outcome.scoreSnapshot.legalBalls >= maxLegalBalls;
    const targetChased =
      innings === 2 &&
      matchAfterSeq.target !== null &&
      outcome.scoreSnapshot.runs >= matchAfterSeq.target;

    let inningsEnded = false;
    let cycleReset = false;
    let matchUpdate: Partial<IMatch>;

    if (innings === 1 && (allOut || oversComplete)) {
      inningsEnded = true;
      matchUpdate = {
        status: "live",
        innings: 2 as InningsNumber,
        battingTeam: matchAfterSeq.teams.b,
        bowlingTeam: matchAfterSeq.teams.a,
        target: outcome.scoreSnapshot.runs + 1,
        score: createEmptyScore(),
      };
    } else if (innings === 2 && (allOut || oversComplete || targetChased)) {
      inningsEnded = true;
      cycleReset = true;
      matchUpdate = {
        status: "live",
        currentCycleId: cycleId + 1,
        innings: 1 as InningsNumber,
        battingTeam: matchAfterSeq.teams.a,
        bowlingTeam: matchAfterSeq.teams.b,
        target: null,
        score: createEmptyScore(),
      };
    } else {
      matchUpdate = {
        status: "live",
        score: outcome.scoreSnapshot,
      };
    }

    const updatedMatch = (await this.store.updateMatch(matchId, matchUpdate)) ?? {
      ...matchAfterSeq,
      ...matchUpdate,
    };

    const serializedBall = serializeBall(persistedBall);
    const serializedMatch = serializeMatch(updatedMatch);

    await this.publisher.publish({
      type: "ball",
      matchId,
      seq,
      payload: serializedBall as unknown as Record<string, unknown>,
    });

    this.commentaryScheduler.enqueue(serializedBall);

    if (outcome.overCompleted) {
      try {
        await this.overScorer.scoreCompletedOver({
          matchId,
          cycleId,
          innings,
          over: outcome.over,
          seq,
        });
      } catch (err) {
        logger.error(
          { err, correlationId: tickId, matchId, cycleId, innings, over: outcome.over },
          "Failed to score predictions on completed over",
        );
      }
    }

    if (inningsEnded) {
      void this.inningsSummaryHandler
        .handle({ matchId, cycleId, innings, seq })
        .catch((err) => {
          logger.error(
            { err, correlationId: tickId, matchId, cycleId, innings },
            "Failed to generate innings summary",
          );
        });
    }

    if (cycleReset) {
      await this.publisher.publish({
        type: "cycle_reset",
        matchId,
        seq,
        payload: {
          cycleId: serializedMatch.currentCycleId,
          match: serializedMatch,
        },
      });
    }

    logger.debug(
      {
        correlationId: tickId,
        matchId,
        seq,
        cycleId,
        innings,
        over: outcome.over,
        ballInOver: outcome.ballInOver,
        totalRuns: outcome.totalRuns,
        isWicket: delivery.isWicket,
        inningsEnded,
        cycleReset,
      },
      "Ball processed and published",
    );

    return {
      ball: serializedBall,
      match: serializedMatch,
      inningsEnded,
      cycleReset,
    };
  }
}
