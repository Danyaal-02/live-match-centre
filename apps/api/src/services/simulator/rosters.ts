export interface TeamLineup {
  batters: string[];
  bowlers: string[];
}

export const TEAM_LINEUPS: Record<string, TeamLineup> = {
  IND: {
    batters: [
      "R. Sharma",
      "Y. Jaiswal",
      "V. Kohli",
      "S. Yadav",
      "R. Pant",
      "H. Pandya",
      "R. Jadeja",
      "A. Patel",
      "J. Bumrah",
      "M. Siraj",
      "A. Singh",
    ],
    bowlers: ["J. Bumrah", "A. Singh", "H. Pandya", "M. Siraj", "A. Patel", "R. Jadeja"],
  },
  AUS: {
    batters: [
      "T. Head",
      "M. Marsh",
      "S. Smith",
      "G. Maxwell",
      "M. Stoinis",
      "J. Inglis",
      "T. David",
      "P. Cummins",
      "M. Starc",
      "A. Zampa",
      "J. Hazlewood",
    ],
    bowlers: ["M. Starc", "P. Cummins", "J. Hazlewood", "A. Zampa", "M. Stoinis", "G. Maxwell"],
  },
};

export function getLineup(team: string): TeamLineup {
  return (
    TEAM_LINEUPS[team] ?? {
      batters: Array.from({ length: 11 }, (_, idx) => `${team} Batter ${idx + 1}`),
      bowlers: Array.from({ length: 6 }, (_, idx) => `${team} Bowler ${idx + 1}`),
    }
  );
}
