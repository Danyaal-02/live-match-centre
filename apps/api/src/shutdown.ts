import type http from "node:http";
import { SHUTDOWN_TIMEOUT_MS } from "./config/constants";
import { getLogger } from "./config/logger";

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
