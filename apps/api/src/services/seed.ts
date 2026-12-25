import bcrypt from "bcryptjs";
import { getEnv } from "../config/env";
import { getLogger } from "../config/logger";
import { Ball, ChatMessage, Match, Prediction, User } from "../models";

export async function ensureIndexes(): Promise<void> {
  await Promise.all([
    User.createIndexes(),
    Match.createIndexes(),
    Ball.createIndexes(),
    Prediction.createIndexes(),
    ChatMessage.createIndexes(),
  ]);
  getLogger().info("MongoDB indexes ensured");
}

export async function seedAdminUser(): Promise<void> {
  const env = getEnv();
  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, env.BCRYPT_ROUNDS);

  await User.findOneAndUpdate(
    { email: env.ADMIN_EMAIL },
    {
      $set: {
        name: env.ADMIN_NAME,
        passwordHash,
        role: "admin",
      },
      $setOnInsert: {
        email: env.ADMIN_EMAIL,
        createdAt: new Date(),
      },
    },
    { upsert: true, new: true },
  );

  getLogger().info({ email: env.ADMIN_EMAIL }, "Admin account seeded");
}

export async function seedDemoMatch(): Promise<void> {
  await Match.findOneAndUpdate(
    { matchId: "demo" },
    {
      $setOnInsert: {
        matchId: "demo",
        title: "Krikbuzz Demo T20",
        teams: { a: "IND", b: "AUS" },
        status: "live",
        currentCycleId: 1,
        lastSeq: 0,
        innings: 1,
        battingTeam: "IND",
        bowlingTeam: "AUS",
        target: null,
        score: {
          runs: 0,
          wickets: 0,
          legalBalls: 0,
          oversDisplay: "0.0",
          runRate: 0,
        },
        inningsSummaries: [],
      },
    },
    { upsert: true, new: true },
  );

  getLogger().info({ matchId: "demo" }, "Demo match ensured");
}

export async function seedDatabase(): Promise<void> {
  await ensureIndexes();
  await seedAdminUser();
  await seedDemoMatch();
}
