import type { IMatch, InningsNumber } from "../../models/Match";
import type { DeliveryCalculation } from "../../types";
import { createEmptyScore } from "../../utils/cricketMath";

export interface MatchTransitionResult {
  inningsEnded: boolean;
  cycleReset: boolean;
  matchUpdate: Partial<IMatch>;
}

export function resolveMatchTransition(
  match: IMatch,
  outcome: DeliveryCalculation,
  oversPerInnings: number,
): MatchTransitionResult {
  const maxLegalBalls = oversPerInnings * 6;
  const allOut = outcome.scoreSnapshot.wickets >= 10;
  const oversComplete = outcome.scoreSnapshot.legalBalls >= maxLegalBalls;
  const targetChased =
    match.innings === 2 && match.target !== null && outcome.scoreSnapshot.runs >= match.target;

  if (match.innings === 1 && (allOut || oversComplete)) {
    return {
      inningsEnded: true,
      cycleReset: false,
      matchUpdate: {
        status: "live",
        innings: 2 as InningsNumber,
        battingTeam: match.teams.b,
        bowlingTeam: match.teams.a,
        target: outcome.scoreSnapshot.runs + 1,
        score: createEmptyScore(),
      },
    };
  }

  if (match.innings === 2 && (allOut || oversComplete || targetChased)) {
    return {
      inningsEnded: true,
      cycleReset: true,
      matchUpdate: {
        status: "live",
        currentCycleId: match.currentCycleId + 1,
        innings: 1 as InningsNumber,
        battingTeam: match.teams.a,
        bowlingTeam: match.teams.b,
        target: null,
        score: createEmptyScore(),
      },
    };
  }

  return {
    inningsEnded: false,
    cycleReset: false,
    matchUpdate: {
      status: "live",
      score: outcome.scoreSnapshot,
    },
  };
}
