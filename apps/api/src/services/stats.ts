import { AppError } from "../middleware/errorHandler";
import { Ball, type ExtrasType, type WicketType } from "../models/Ball";
import { Match, type IMatch, type InningsNumber } from "../models/Match";
import { formatOversDisplay, serializeMatch, type SerializedMatch } from "./scoring";

export interface BatterStat {
  batter: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
}

export interface BowlerStat {
  bowler: string;
  wickets: number;
  runsConceded: number;
  legalBalls: number;
  oversDisplay: string;
  economy: number;
}

export interface PhaseStat {
  phase: "powerplay" | "middle" | "death";
  runs: number;
  wickets: number;
  legalBalls: number;
  oversDisplay: string;
}

export interface RecentBallStat {
  seq: number;
  innings: InningsNumber;
  over: number;
  ballInOver: number | null;
  batter: string;
  bowler: string;
  runsOffBat: number;
  extras: { type: ExtrasType; runs: number };
  totalRuns: number;
  isWicket: boolean;
  wicketType: WicketType | null;
  scoreRuns: number;
  scoreWickets: number;
  oversDisplay: string;
}

export interface FallOfWicketStat {
  wicketNumber: number;
  innings: InningsNumber;
  over: number;
  ballInOver: number | null;
  batter: string;
  bowler: string;
  wicketType: WicketType | null;
  scoreRuns: number;
}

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

export interface StatsFilter {
  matchId: string;
  cycleId: number;
  innings?: InningsNumber;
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

function buildMatchStage(filter: StatsFilter): Record<string, unknown> {
  const match: Record<string, unknown> = {
    matchId: filter.matchId,
    cycleId: filter.cycleId,
  };
  if (filter.innings !== undefined) {
    match.innings = filter.innings;
  }
  return match;
}

const PHASE_ORDER: readonly PhaseStat["phase"][] = ["powerplay", "middle", "death"];

export class MongooseStatsStore implements StatsStore {
  async findMatch(matchId: string): Promise<IMatch | null> {
    return Match.findOne({ matchId }).lean<IMatch>();
  }

  async getTopBatters(filter: StatsFilter): Promise<BatterStat[]> {
    const rows = await Ball.aggregate<{
      _id: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
    }>([
      { $match: buildMatchStage(filter) },
      {
        $group: {
          _id: "$batter",
          runs: { $sum: "$runsOffBat" },
          balls: {
            $sum: {
              $cond: [{ $ne: ["$extras.type", "wide"] }, 1, 0],
            },
          },
          fours: {
            $sum: {
              $cond: [{ $eq: ["$runsOffBat", 4] }, 1, 0],
            },
          },
          sixes: {
            $sum: {
              $cond: [{ $eq: ["$runsOffBat", 6] }, 1, 0],
            },
          },
        },
      },
      { $sort: { runs: -1, balls: 1, _id: 1 } },
      { $limit: 5 },
    ]);

    return rows.map((row) => ({
      batter: row._id,
      runs: row.runs,
      balls: row.balls,
      fours: row.fours,
      sixes: row.sixes,
      strikeRate: row.balls > 0 ? Number(((row.runs / row.balls) * 100).toFixed(2)) : 0,
    }));
  }

  async getTopBowlers(filter: StatsFilter): Promise<BowlerStat[]> {
    const rows = await Ball.aggregate<{
      _id: string;
      wickets: number;
      runsConceded: number;
      legalBalls: number;
    }>([
      { $match: buildMatchStage(filter) },
      {
        $group: {
          _id: "$bowler",
          wickets: {
            $sum: {
              $cond: [
                {
                  $and: [{ $eq: ["$isWicket", true] }, { $ne: ["$wicketType", "run_out"] }],
                },
                1,
                0,
              ],
            },
          },
          runsConceded: {
            $sum: {
              $cond: [
                { $in: ["$extras.type", ["bye", "legbye"]] },
                0,
                "$totalRuns",
              ],
            },
          },
          legalBalls: {
            $sum: {
              $cond: [{ $eq: ["$isLegal", true] }, 1, 0],
            },
          },
        },
      },
      { $sort: { wickets: -1, runsConceded: 1, _id: 1 } },
      { $limit: 5 },
    ]);

    return rows.map((row) => ({
      bowler: row._id,
      wickets: row.wickets,
      runsConceded: row.runsConceded,
      legalBalls: row.legalBalls,
      oversDisplay: formatOversDisplay(row.legalBalls),
      economy:
        row.legalBalls > 0 ? Number(((row.runsConceded / row.legalBalls) * 6).toFixed(2)) : 0,
    }));
  }

  async getPhaseBreakdown(filter: StatsFilter): Promise<PhaseStat[]> {
    const rows = await Ball.aggregate<{
      _id: PhaseStat["phase"];
      runs: number;
      wickets: number;
      legalBalls: number;
    }>([
      { $match: buildMatchStage(filter) },
      {
        $project: {
          phase: {
            $cond: [
              { $lte: ["$over", 6] },
              "powerplay",
              { $cond: [{ $lte: ["$over", 15] }, "middle", "death"] },
            ],
          },
          totalRuns: 1,
          isWicket: 1,
          isLegal: 1,
        },
      },
      {
        $group: {
          _id: "$phase",
          runs: { $sum: "$totalRuns" },
          wickets: {
            $sum: { $cond: [{ $eq: ["$isWicket", true] }, 1, 0] },
          },
          legalBalls: {
            $sum: { $cond: [{ $eq: ["$isLegal", true] }, 1, 0] },
          },
        },
      },
    ]);

    const byPhase = new Map(rows.map((r) => [r._id, r]));
    return PHASE_ORDER.map((phase) => {
      const entry = byPhase.get(phase);
      const legalBalls = entry?.legalBalls ?? 0;
      return {
        phase,
        runs: entry?.runs ?? 0,
        wickets: entry?.wickets ?? 0,
        legalBalls,
        oversDisplay: formatOversDisplay(legalBalls),
      };
    });
  }

  async getLastSixBalls(filter: StatsFilter): Promise<RecentBallStat[]> {
    const rows = await Ball.find(buildMatchStage(filter))
      .sort({ seq: -1 })
      .limit(6)
      .lean();

    return rows.reverse().map((ball) => ({
      seq: ball.seq,
      innings: ball.innings,
      over: ball.over,
      ballInOver: ball.ballInOver,
      batter: ball.batter,
      bowler: ball.bowler,
      runsOffBat: ball.runsOffBat,
      extras: { type: ball.extras.type, runs: ball.extras.runs },
      totalRuns: ball.totalRuns,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
      scoreRuns: ball.scoreSnapshot.runs,
      scoreWickets: ball.scoreSnapshot.wickets,
      oversDisplay: ball.scoreSnapshot.oversDisplay,
    }));
  }

  async getFallOfWickets(filter: StatsFilter): Promise<FallOfWicketStat[]> {
    const rows = await Ball.find({ ...buildMatchStage(filter), isWicket: true })
      .sort({ seq: 1 })
      .lean();

    return rows.map((ball, idx) => ({
      wicketNumber: idx + 1,
      innings: ball.innings,
      over: ball.over,
      ballInOver: ball.ballInOver,
      batter: ball.batter,
      bowler: ball.bowler,
      wicketType: ball.wicketType,
      scoreRuns: ball.scoreSnapshot.runs,
    }));
  }

  async getInningsTotals(filter: StatsFilter): Promise<{
    runs: number;
    wickets: number;
    legalBalls: number;
  }> {
    const rows = await Ball.aggregate<{
      runs: number;
      wickets: number;
      legalBalls: number;
    }>([
      { $match: buildMatchStage(filter) },
      {
        $group: {
          _id: null,
          runs: { $sum: "$totalRuns" },
          wickets: { $sum: { $cond: [{ $eq: ["$isWicket", true] }, 1, 0] } },
          legalBalls: { $sum: { $cond: [{ $eq: ["$isLegal", true] }, 1, 0] } },
        },
      },
    ]);
    return {
      runs: rows[0]?.runs ?? 0,
      wickets: rows[0]?.wickets ?? 0,
      legalBalls: rows[0]?.legalBalls ?? 0,
    };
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
