import { getEnv } from "../../config/env";
import { getLogger } from "../../config/logger";
import type { IBall } from "../../models/Ball";
import type { IMatch } from "../../models/Match";
import { ballRepository } from "../../repositories/ball.repo";
import { matchRepository } from "../../repositories/match.repo";
import type { DeliveryInput, MatchEventEnvelope, SerializedBall, SerializedMatch } from "../../types";
import { computeDeliveryOutcome } from "../../utils/cricketMath";
import { randomId } from "../../utils/crypto";
import { AppError } from "../../utils/errors";
import { serializeBall, serializeMatch } from "../../ws/serializer";
import {
  CommentaryQueue,
  InningsSummaryService,
  type CommentaryScheduler,
  type InningsSummaryHandler,
} from "../ai";
import { notificationService, type WicketNotifier } from "../notification.service";
import { PredictionService, type OverScorer } from "../prediction.service";
import { publishMatchEvent } from "../pubsub.service";
import { generateRandomDelivery } from "./delivery";
import { getLineup } from "./rosters";
import { resolveMatchTransition } from "./transition";

export { generateRandomDelivery } from "./delivery";
export { resolveMatchTransition, type MatchTransitionResult } from "./transition";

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
  wicketNotifier?: WicketNotifier;
  oversPerInnings?: number;
  rng?: () => number;
}

export class BallEngine {
  private readonly store: BallEngineStore;
  private readonly publisher: BallEnginePublisher;
  private readonly overScorer: OverScorer;
  private readonly commentaryScheduler: CommentaryScheduler;
  private readonly inningsSummaryHandler: InningsSummaryHandler;
  private readonly wicketNotifier: WicketNotifier;
  private readonly oversPerInnings: number;
  private readonly rng: () => number;
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(options: BallEngineOptions = {}) {
    this.store = options.store ?? new MongooseBallEngineStore();
    this.publisher = options.publisher ?? new RedisEventPublisher();
    this.overScorer = options.overScorer ?? new PredictionService();
    this.commentaryScheduler = options.commentaryScheduler ?? new CommentaryQueue();
    this.inningsSummaryHandler = options.inningsSummaryHandler ?? new InningsSummaryService();
    this.wicketNotifier = options.wicketNotifier ?? notificationService;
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
    const delivery = overrideDelivery ?? generateRandomDelivery(this.rng);
    const outcome = computeDeliveryOutcome(matchAfterSeq.score, delivery);

    const battingLineup = getLineup(matchAfterSeq.battingTeam);
    const bowlingLineup = getLineup(matchAfterSeq.bowlingTeam);
    const batterIdx = Math.min(battingLineup.batters.length - 1, matchAfterSeq.score.wickets);
    const bowlerIdx = (outcome.over - 1) % bowlingLineup.bowlers.length;

    const persistedBall = await this.store.createBall({
      matchId,
      cycleId,
      seq,
      innings,
      over: outcome.over,
      ballInOver: outcome.ballInOver,
      batter: battingLineup.batters[batterIdx] ?? "Batter",
      bowler: bowlingLineup.bowlers[bowlerIdx] ?? "Bowler",
      runsOffBat: delivery.runsOffBat,
      extras: { type: delivery.extras.type, runs: delivery.extras.runs },
      totalRuns: outcome.totalRuns,
      isLegal: outcome.isLegal,
      isWicket: delivery.isWicket,
      wicketType: delivery.isWicket ? delivery.wicketType : null,
      scoreSnapshot: outcome.scoreSnapshot,
      commentary: null,
      timestamp: new Date(),
    });

    const { inningsEnded, cycleReset, matchUpdate } = resolveMatchTransition(
      matchAfterSeq,
      outcome,
      this.oversPerInnings,
    );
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

    if (serializedBall.isWicket) {
      void this.wicketNotifier.notifyWicket(serializedBall).catch((err) => {
        logger.error(
          { err, correlationId: tickId, matchId, seq },
          "Failed to dispatch wicket push notifications",
        );
      });
    }

    if (outcome.overCompleted) {
      try {
        await this.overScorer.scoreCompletedOver({ matchId, cycleId, innings, over: outcome.over, seq });
      } catch (err) {
        logger.error(
          { err, correlationId: tickId, matchId, cycleId, innings, over: outcome.over },
          "Failed to score predictions on completed over",
        );
      }
    }

    if (inningsEnded) {
      void this.inningsSummaryHandler.handle({ matchId, cycleId, innings, seq }).catch((err) => {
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
        payload: { cycleId: serializedMatch.currentCycleId, match: serializedMatch },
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

    return { ball: serializedBall, match: serializedMatch, inningsEnded, cycleReset };
  }
}
