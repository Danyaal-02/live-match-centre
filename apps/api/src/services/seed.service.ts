import { DEMO_MATCH_ID } from "../config/constants";
import { getEnv } from "../config/env";
import { getLogger } from "../config/logger";
import { ballRepository } from "../repositories/ball.repo";
import { chatRepository } from "../repositories/chat.repo";
import { matchRepository } from "../repositories/match.repo";
import { predictionRepository } from "../repositories/prediction.repo";
import { userRepository } from "../repositories/user.repo";
import { createEmptyScore } from "../utils/cricketMath";
import { hashPassword } from "../utils/crypto";

export async function ensureIndexes(): Promise<void> {
  await Promise.all([
    userRepository.ensureIndexes(),
    matchRepository.ensureIndexes(),
    ballRepository.ensureIndexes(),
    predictionRepository.ensureIndexes(),
    chatRepository.ensureIndexes(),
  ]);
  getLogger().info("MongoDB indexes ensured");
}

export async function seedAdminUser(): Promise<void> {
  const env = getEnv();
  const passwordHash = await hashPassword(env.ADMIN_PASSWORD, env.BCRYPT_ROUNDS);
  await userRepository.upsertAdmin({
    name: env.ADMIN_NAME,
    email: env.ADMIN_EMAIL,
    passwordHash,
  });
  getLogger().info({ email: env.ADMIN_EMAIL }, "Admin account seeded");
}

export async function seedDemoMatch(): Promise<void> {
  await matchRepository.ensureDemoMatch({
    matchId: DEMO_MATCH_ID,
    title: "Krikbuzz Demo T20",
    teams: { a: "IND", b: "AUS" },
    status: "live",
    currentCycleId: 1,
    lastSeq: 0,
    innings: 1,
    battingTeam: "IND",
    bowlingTeam: "AUS",
    target: null,
    score: createEmptyScore(),
    inningsSummaries: [],
  });
  getLogger().info({ matchId: DEMO_MATCH_ID }, "Demo match ensured");
}

export async function seedDatabase(): Promise<void> {
  await ensureIndexes();
  await seedAdminUser();
  await seedDemoMatch();
}
