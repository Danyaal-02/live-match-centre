import type { IBall } from "../models/Ball";
import type { IMatch } from "../models/Match";
import { ballRepository } from "../repositories/ball.repo";
import { matchRepository } from "../repositories/match.repo";
import type { SerializedBall, SerializedMatch } from "../types";
import { AppError } from "../utils/errors";
import { serializeBall, serializeMatch } from "../ws/serializer";

export interface MatchServiceDeps {
  listMatches?: () => Promise<IMatch[]>;
  findMatch?: (matchId: string) => Promise<IMatch | null>;
  findBallsSince?: (matchId: string, since: number) => Promise<IBall[]>;
}

export class MatchService {
  private readonly listMatchesFn: () => Promise<IMatch[]>;
  private readonly findMatchFn: (matchId: string) => Promise<IMatch | null>;
  private readonly findBallsSinceFn: (matchId: string, since: number) => Promise<IBall[]>;

  constructor(deps: MatchServiceDeps = {}) {
    this.listMatchesFn = deps.listMatches ?? (() => matchRepository.listAll());
    this.findMatchFn = deps.findMatch ?? ((id) => matchRepository.findByMatchId(id));
    this.findBallsSinceFn = deps.findBallsSince ?? ((id, since) => ballRepository.findSince(id, since));
  }

  async listMatches(): Promise<SerializedMatch[]> {
    const matches = await this.listMatchesFn();
    return matches.map(serializeMatch);
  }

  async getBallsSince(matchId: string, since: number): Promise<SerializedBall[]> {
    const match = await this.findMatchFn(matchId);
    if (!match) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }
    const balls = await this.findBallsSinceFn(matchId, since);
    return balls.map(serializeBall);
  }
}
