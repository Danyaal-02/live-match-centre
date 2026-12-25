import { Match, type IMatch, type InningsSummary } from "../models/Match";

export interface MatchRepository {
  listAll(): Promise<IMatch[]>;
  findByMatchId(matchId: string): Promise<IMatch | null>;
  incrementLastSeq(matchId: string): Promise<IMatch | null>;
  updateByMatchId(matchId: string, update: Partial<IMatch>): Promise<IMatch | null>;
  appendInningsSummary(matchId: string, summary: InningsSummary): Promise<void>;
  ensureDemoMatch(doc: IMatch): Promise<void>;
  ensureIndexes(): Promise<void>;
}

export class MongooseMatchRepository implements MatchRepository {
  async listAll(): Promise<IMatch[]> {
    return Match.find().sort({ matchId: 1 }).lean<IMatch[]>();
  }

  async findByMatchId(matchId: string): Promise<IMatch | null> {
    return Match.findOne({ matchId }).lean<IMatch>();
  }

  async incrementLastSeq(matchId: string): Promise<IMatch | null> {
    return Match.findOneAndUpdate(
      { matchId },
      { $inc: { lastSeq: 1 } },
      { new: true },
    ).lean<IMatch>();
  }

  async updateByMatchId(matchId: string, update: Partial<IMatch>): Promise<IMatch | null> {
    return Match.findOneAndUpdate({ matchId }, { $set: update }, { new: true }).lean<IMatch>();
  }

  async appendInningsSummary(matchId: string, summary: InningsSummary): Promise<void> {
    await Match.updateOne({ matchId }, { $push: { inningsSummaries: summary } });
  }

  async ensureDemoMatch(doc: IMatch): Promise<void> {
    await Match.findOneAndUpdate(
      { matchId: doc.matchId },
      { $setOnInsert: doc },
      { upsert: true, new: true },
    );
  }

  async ensureIndexes(): Promise<void> {
    await Match.createIndexes();
  }
}

export const matchRepository = new MongooseMatchRepository();
