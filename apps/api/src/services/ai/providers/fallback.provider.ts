import { INSUFFICIENT_DATA_ANSWER } from "../../../config/constants";
import type { SerializedBall } from "../../../types";
import type { InningsSummaryContext, MatchStatsContext } from "../../stats.service";

const ABUSIVE_PATTERNS: readonly RegExp[] = [
  /\b(fuck|fucking|fucker|motherfucker|shit|bullshit|bitch|asshole|bastard|cunt|dick|pussy)\b/i,
  /\b(nigger|faggot|retard|kys|kill yourself)\b/i,
  /\b(idiot|moron|scammer)\b/i,
  /(https?:\/\/\S+){2,}/i,
];

export function matchesAbuseFilter(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  return ABUSIVE_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function buildFallbackCommentary(ball: SerializedBall): string {
  const deliveryLabel =
    ball.ballInOver !== null
      ? `${ball.over - 1}.${ball.ballInOver}`
      : `${ball.scoreSnapshot.oversDisplay}`;
  if (ball.isWicket) {
    const how = ball.wicketType ? ball.wicketType.replace("_", " ") : "out";
    return `WICKET at ${deliveryLabel}! ${ball.batter} is ${how} off ${ball.bowler}. Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.extras.type === "wide") {
    return `Wide ball from ${ball.bowler} (${ball.extras.runs} extra). Score moves to ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.extras.type === "noball") {
    return `No-ball from ${ball.bowler}! ${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"} added. Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.runsOffBat === 6) {
    return `SIX! ${ball.batter} launches ${ball.bowler} over the ropes! Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.runsOffBat === 4) {
    return `FOUR! ${ball.batter} finds the boundary off ${ball.bowler}. Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  if (ball.totalRuns === 0) {
    return `Dot ball at ${deliveryLabel} — tight line from ${ball.bowler} to ${ball.batter}.`;
  }
  if (ball.extras.type === "bye" || ball.extras.type === "legbye") {
    return `${ball.extras.runs} ${ball.extras.type} taken off ${ball.bowler}. Score: ${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}.`;
  }
  return `${ball.batter} takes ${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"} off ${ball.bowler} (${ball.scoreSnapshot.runs}/${ball.scoreSnapshot.wickets}).`;
}

export function buildFallbackMatchAnswer(question: string, context: MatchStatsContext): string {
  const q = question.toLowerCase();
  const { match, topBatters, topBowlers, phaseBreakdown, lastSixBalls, fallOfWickets } = context;

  if (
    /\b(weather|rain|forecast|pitch report|stadium capacity|ticket|salary|age|birthday|wife|umpire|referee|next match|world cup history|odds|betting)\b/.test(
      q,
    )
  ) {
    return INSUFFICIENT_DATA_ANSWER;
  }

  if (/\b(last 6|last six|recent balls|last over|recent deliveries)\b/.test(q)) {
    if (lastSixBalls.length === 0) {
      return INSUFFICIENT_DATA_ANSWER;
    }
    const items = lastSixBalls.map((b) =>
      b.isWicket
        ? `W(${b.batter})`
        : `${b.totalRuns}${b.extras.type !== "none" ? `(${b.extras.type})` : ""}`,
    );
    return `Last ${lastSixBalls.length} ball${lastSixBalls.length === 1 ? "" : "s"}: ${items.join(", ")}. Current score: ${match.score.runs}/${match.score.wickets} (${match.score.oversDisplay}).`;
  }

  if (/\b(fall of wickets|fow|wickets fell|dismissals|who got out)\b/.test(q)) {
    if (fallOfWickets.length === 0) {
      return `No wickets have fallen yet in cycle ${context.cycleId}. Score: ${match.score.runs}/${match.score.wickets} (${match.score.oversDisplay}).`;
    }
    const parts = fallOfWickets.map(
      (w) =>
        `${w.wicketNumber}. ${w.batter} (${w.wicketType ?? "out"} b ${w.bowler}) at ${w.scoreRuns} in over ${w.over}`,
    );
    return `Fall of wickets: ${parts.join("; ")}.`;
  }

  if (/\b(phase|powerplay|middle overs|death overs)\b/.test(q)) {
    const activePhases = phaseBreakdown.filter((p) => p.legalBalls > 0 || p.runs > 0);
    if (activePhases.length === 0) {
      return INSUFFICIENT_DATA_ANSWER;
    }
    const parts = activePhases.map(
      (p) => `${p.phase}: ${p.runs}/${p.wickets} in ${p.oversDisplay} ov`,
    );
    return `Phase breakdown (cycle ${context.cycleId}): ${parts.join(" | ")}.`;
  }

  if (
    /\b(top scorer|top batter|top batsman|highest scorer|most runs|leading scorer|best batter|batters|batting)\b/.test(
      q,
    )
  ) {
    const top = topBatters[0];
    if (!top) {
      return INSUFFICIENT_DATA_ANSWER;
    }
    const summary = topBatters
      .slice(0, 3)
      .map((b) => `${b.batter} ${b.runs} (${b.balls})`)
      .join(", ");
    return `Top batters: ${summary}. Leader: ${top.batter} with ${top.runs} runs off ${top.balls} balls (SR ${top.strikeRate}).`;
  }

  if (/\b(top bowler|most wickets|leading wicket|best bowler|bowlers|bowling)\b/.test(q)) {
    const top = topBowlers[0];
    if (!top) {
      return INSUFFICIENT_DATA_ANSWER;
    }
    const summary = topBowlers
      .slice(0, 3)
      .map((b) => `${b.bowler} ${b.wickets}/${b.runsConceded} (${b.oversDisplay})`)
      .join(", ");
    return `Top bowlers: ${summary}. Leader: ${top.bowler} with ${top.wickets} wicket${top.wickets === 1 ? "" : "s"} for ${top.runsConceded} runs (econ ${top.economy}).`;
  }

  if (/\b(target|need to win|chase|chasing)\b/.test(q)) {
    if (match.target === null) {
      return `No target has been set yet (${match.battingTeam} are batting in innings ${match.innings} at ${match.score.runs}/${match.score.wickets} in ${match.score.oversDisplay}).`;
    }
    const remaining = Math.max(0, match.target - match.score.runs);
    return `Target is ${match.target}. ${match.battingTeam} are ${match.score.runs}/${match.score.wickets} (${match.score.oversDisplay}) and need ${remaining} more run${remaining === 1 ? "" : "s"}.`;
  }

  if (/\b(score|scorecard|run rate|overs|status|winning|who is batting|innings)\b/.test(q)) {
    const targetNote = match.target !== null ? ` chasing ${match.target}` : "";
    return `${match.battingTeam} are ${match.score.runs}/${match.score.wickets} in ${match.score.oversDisplay} overs (RR ${match.score.runRate}) in innings ${match.innings}${targetNote}.`;
  }

  return INSUFFICIENT_DATA_ANSWER;
}

export function buildFallbackInningsHighlights(
  context: InningsSummaryContext,
): [string, string, string] {
  const h1 = `${context.battingTeam} posted ${context.totalRuns}/${context.wickets} in ${context.oversDisplay} overs (RR ${context.runRate}).`;
  const topBatter = context.topBatters[0];
  const h2 = topBatter
    ? `${topBatter.batter} led the batting with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours}x4, ${topBatter.sixes}x6).`
    : `No batter statistics were recorded for innings ${context.innings}.`;
  const topBowler = context.topBowlers[0];
  const h3 = topBowler
    ? `${topBowler.bowler} headed the attack with ${topBowler.wickets}/${topBowler.runsConceded} in ${topBowler.oversDisplay} overs (econ ${topBowler.economy}).`
    : `${context.fallOfWickets.length} wicket${context.fallOfWickets.length === 1 ? "" : "s"} fell across the innings.`;
  return [h1, h2, h3];
}
