export const queryKeys = {
  matches: () => ["matches"] as const,
  balls: (matchId: string, since = 0) => ["matches", matchId, "balls", since] as const,
  leaderboard: (matchId: string, cycle: "all" | "current") =>
    ["matches", matchId, "leaderboard", cycle] as const,
};
