import http from "node:http";
import { createApp } from "./app";
import { connectDatabase, disconnectDatabase } from "./config/db";
import { getEnv } from "./config/env";
import { getLogger } from "./config/logger";
import { connectRedis, disconnectRedis } from "./config/redis";
import { disconnectPubSub, subscribeMatchEvents } from "./services/pubsub.service";
import { seedDatabase } from "./services/seed.service";
import { DemoSimulator } from "./services/simulator";
import { createGracefulShutdown } from "./shutdown";
import { MatchWsHub } from "./ws/hub";

export { createGracefulShutdown, type GracefulShutdownDeps } from "./shutdown";

async function bootstrap(): Promise<void> {
  // Fail fast on invalid environment configuration before connecting to services.
  const env = getEnv();
  const logger = getLogger();

  await connectDatabase();
  await connectRedis();
  await seedDatabase();

  const demoSimulator = new DemoSimulator();
  const app = createApp({
    simulate: {
      ballEngine: demoSimulator.getBallEngine(),
      demoSimulator,
    },
  });
  const server = http.createServer(app);
  const wsHub = new MatchWsHub();
  wsHub.attach(server);

  const unsubscribeEvents = await subscribeMatchEvents((envelope) => {
    wsHub.broadcastEvent(envelope);
  });

  if (env.SIMULATOR_ENABLED) {
    demoSimulator.start();
  } else {
    logger.info("Demo simulator disabled via SIMULATOR_ENABLED=false");
  }

  server.listen(env.PORT, () => {
    logger.info({ port: env.PORT }, "Krikbuzz API listening");
  });

  const shutdown = createGracefulShutdown({
    server,
    unsubscribeEvents,
    stopSimulator: () => demoSimulator.stop(),
    clearCommentaryQueue: () => demoSimulator.getBallEngine().getCommentaryScheduler().clear(),
    closeWsHub: () => wsHub.close(),
    disconnectPubSub,
    disconnectRedis,
    disconnectDatabase,
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error("Failed to start Krikbuzz API:", err);
    process.exit(1);
  });
}
