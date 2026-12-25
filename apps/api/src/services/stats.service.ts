import type { IMatch, InningsNumber } from "../models/Match";
import {
  ballRepository,
  type BatterStat,
  type BowlerStat,
  type FallOfWicketStat,
  type PhaseStat,
  type RecentBallStat,
  type StatsFilter,
} from "../repositories/ball.repo";
import { matchRepository } from "../repositories/match.repo";
import type { SerializedMatch } from "../types";
import { formatOversDisplay } from "../utils/cricketMath";
import { AppError } from "../utils/errors";
import { serializeMatch } from "../ws/serializer";

export type { BatterStat, BowlerStat, FallOfWicketStat, PhaseStat, RecentBallStat, StatsFilter };

export interface MatchStatsContext {
  match: SerializedMatch;
  cycleId: number;
  topBatters: BatterStat[];
  topBowlers: BowlerStat[];
  phaseBreakdown: PhaseStat[];
  lastSixBalls: RecentBallStat[];
  fallOfWickets: FallOfWicketStat[];
}

export interface InningsSummaryContext {
  matchId: string;
  title: string;
  cycleId: number;
  innings: InningsNumber;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
  runRate: number;
  topBatters: BatterStat[];
  topBowlers: BowlerStat[];
  phaseBreakdown: PhaseStat[];
  fallOfWickets: FallOfWicketStat[];
}

export interface StatsStore {
  findMatch(matchId: string): Promise<IMatch | null>;
  getTopBatters(filter: StatsFilter): Promise<BatterStat[]>;
  getTopBowlers(filter: StatsFilter): Promise<BowlerStat[]>;
  getPhaseBreakdown(filter: StatsFilter): Promise<PhaseStat[]>;
  getLastSixBalls(filter: StatsFilter): Promise<RecentBallStat[]>;
  getFallOfWickets(filter: StatsFilter): Promise<FallOfWicketStat[]>;
  getInningsTotals(filter: StatsFilter): Promise<{
    runs: number;
    wickets: number;
    legalBalls: number;
  }>;
}

export class MongooseStatsStore implements StatsStore {
  findMatch(matchId: string): Promise<IMatch | null> {
    return matchRepository.findByMatchId(matchId);
  }

  getTopBatters(filter: StatsFilter): Promise<BatterStat[]> {
    return ballRepository.getTopBatters(filter);
  }

  getTopBowlers(filter: StatsFilter): Promise<BowlerStat[]> {
    return ballRepository.getTopBowlers(filter);
  }

  getPhaseBreakdown(filter: StatsFilter): Promise<PhaseStat[]> {
    return ballRepository.getPhaseBreakdown(filter);
  }

  getLastSixBalls(filter: StatsFilter): Promise<RecentBallStat[]> {
    return ballRepository.getLastSixBalls(filter);
  }

  getFallOfWickets(filter: StatsFilter): Promise<FallOfWicketStat[]> {
    return ballRepository.getFallOfWickets(filter);
  }

  getInningsTotals(filter: StatsFilter) {
    return ballRepository.getInningsTotals(filter);
  }
}

export class MatchStatsService {
  private readonly store: StatsStore;

  constructor(store: StatsStore = new MongooseStatsStore()) {
    this.store = store;
  }

  async getMatchStatsContext(matchId: string): Promise<MatchStatsContext> {
    const match = await this.store.findMatch(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const filter: StatsFilter = {
      matchId,
      cycleId: match.currentCycleId,
    };

    const [topBatters, topBowlers, phaseBreakdown, lastSixBalls, fallOfWickets] =
      await Promise.all([
        this.store.getTopBatters(filter),
        this.store.getTopBowlers(filter),
        this.store.getPhaseBreakdown(filter),
        this.store.getLastSixBalls(filter),
        this.store.getFallOfWickets(filter),
      ]);

    return {
      match: serializeMatch(match),
      cycleId: match.currentCycleId,
      topBatters,
      topBowlers,
      phaseBreakdown,
      lastSixBalls,
      fallOfWickets,
    };
  }

  async getInningsSummaryContext(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
  ): Promise<InningsSummaryContext> {
    const match = await this.store.findMatch(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    const filter: StatsFilter = { matchId, cycleId, innings };
    const [totals, topBatters, topBowlers, phaseBreakdown, fallOfWickets] = await Promise.all([
      this.store.getInningsTotals(filter),
      this.store.getTopBatters(filter),
      this.store.getTopBowlers(filter),
      this.store.getPhaseBreakdown(filter),
      this.store.getFallOfWickets(filter),
    ]);

    const battingTeam = innings === 1 ? match.teams.a : match.teams.b;
    const bowlingTeam = innings === 1 ? match.teams.b : match.teams.a;

    return {
      matchId,
      title: match.title,
      cycleId,
      innings,
      battingTeam,
      bowlingTeam,
      totalRuns: totals.runs,
      wickets: totals.wickets,
      legalBalls: totals.legalBalls,
      oversDisplay: formatOversDisplay(totals.legalBalls),
      runRate:
        totals.legalBalls > 0 ? Number(((totals.runs / totals.legalBalls) * 6).toFixed(2)) : 0,
      topBatters,
      topBowlers,
      phaseBreakdown,
      fallOfWickets,
    };
  }
}
