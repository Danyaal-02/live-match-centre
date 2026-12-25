import { Ball, type ExtrasType, type IBall, type WicketType } from "../models/Ball";
import type { InningsNumber } from "../models/Match";
import { formatOversDisplay } from "../utils/cricketMath";

export interface StatsFilter {
  matchId: string;
  cycleId: number;
  innings?: InningsNumber;
}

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

const PHASE_ORDER: readonly PhaseStat["phase"][] = ["powerplay", "middle", "death"];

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

export class MongooseBallRepository {
  async create(ball: IBall): Promise<IBall> {
    const created = await Ball.create(ball);
    return created.toObject();
  }

  async findSince(matchId: string, since: number): Promise<IBall[]> {
    return Ball.find({ matchId, seq: { $gt: since } })
      .sort({ seq: 1 })
      .lean<IBall[]>();
  }

  async findLastForCycle(matchId: string, cycleId: number, limit: number): Promise<IBall[]> {
    const recentDesc = await Ball.find({ matchId, cycleId })
      .sort({ seq: -1 })
      .limit(limit)
      .lean<IBall[]>();
    return recentDesc.reverse();
  }

  async existsForOver(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<boolean> {
    const existing = await Ball.exists({ matchId, cycleId, innings, over });
    return existing !== null;
  }

  async sumOverRuns(
    matchId: string,
    cycleId: number,
    innings: InningsNumber,
    over: number,
  ): Promise<number> {
    const rows = await Ball.aggregate<{ total: number }>([
      { $match: { matchId, cycleId, innings, over } },
      { $group: { _id: null, total: { $sum: "$totalRuns" } } },
    ]);
    return rows[0]?.total ?? 0;
  }

  async updateCommentary(matchId: string, seq: number, text: string): Promise<void> {
    await Ball.updateOne({ matchId, seq }, { $set: { commentary: text } });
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

  async ensureIndexes(): Promise<void> {
    await Ball.createIndexes();
  }
}

export const ballRepository = new MongooseBallRepository();
