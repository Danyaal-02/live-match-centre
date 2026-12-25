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

export interface GracefulShutdownDeps {
  server: http.Server;
  unsubscribeEvents: () => void;
  stopSimulator: () => Promise<void>;
  clearCommentaryQueue?: () => void;
  closeWsHub: () => Promise<void>;
  disconnectPubSub: () => Promise<void>;
  disconnectRedis: () => Promise<void>;
  disconnectDatabase: () => Promise<void>;
  timeoutMs?: number;
  onExit?: (code: number) => void;
}

export function createGracefulShutdown(deps: GracefulShutdownDeps) {
  const logger = getLogger();
  const timeoutMs = deps.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const onExit = deps.onExit ?? ((code: number) => process.exit(code));
  let shuttingDown = false;

  return async (signal: NodeJS.Signals): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, "Graceful shutdown initiated");

    const forceTimer = setTimeout(() => {
      logger.error("Graceful shutdown timed out; forcing exit");
      onExit(1);
    }, timeoutMs);
    forceTimer.unref();

    try {
      deps.unsubscribeEvents();
      await deps.stopSimulator();
      deps.clearCommentaryQueue?.();
      await deps.closeWsHub();
      await new Promise<void>((resolve, reject) => {
        deps.server.close((err) => {
          if (err) {
            reject(err);
            return;
          }
          resolve();
        });
        deps.server.closeIdleConnections?.();
      });
      await Promise.allSettled([
        deps.disconnectPubSub(),
        deps.disconnectRedis(),
        deps.disconnectDatabase(),
      ]);
      clearTimeout(forceTimer);
      logger.info("Graceful shutdown complete");
      onExit(0);
    } catch (err) {
      clearTimeout(forceTimer);
      logger.error({ err }, "Error during graceful shutdown");
      onExit(1);
    }
  };
}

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
