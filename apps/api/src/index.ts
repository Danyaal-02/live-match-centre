import http from "node:http";
import { createApp } from "./app";
import { connectDatabase, disconnectDatabase } from "./config/db";
import { getEnv } from "./config/env";
import { getLogger } from "./config/logger";
import { connectRedis, disconnectRedis } from "./config/redis";
import { disconnectPubSub, subscribeMatchEvents } from "./services/pubsub";
import { seedDatabase } from "./services/seed";
import { DemoSimulator } from "./services/simulator";
import { MatchWsHub } from "./ws/hub";

const SHUTDOWN_TIMEOUT_MS = 10_000;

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

  let shuttingDown = false;

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, "Graceful shutdown initiated");

    const forceTimer = setTimeout(() => {
      logger.error("Graceful shutdown timed out; forcing exit");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forceTimer.unref();

    try {
      unsubscribeEvents();
      await demoSimulator.stop();
      await wsHub.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
      });
      await Promise.allSettled([disconnectPubSub(), disconnectRedis(), disconnectDatabase()]);
      clearTimeout(forceTimer);
      logger.info("Graceful shutdown complete");
      process.exit(0);
    } catch (err) {
      clearTimeout(forceTimer);
      logger.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start Krikbuzz API:", err);
  process.exit(1);
});
