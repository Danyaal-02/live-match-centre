import pino from "pino";
import type { Logger } from "pino";
import { getEnv } from "./env";

let cachedLogger: Logger | null = null;

export function getLogger(): Logger {
  if (!cachedLogger) {
    const env = getEnv();
    cachedLogger = pino({
      level: env.LOG_LEVEL,
      base: {
        service: "krikbuzz-api",
        instanceId: env.INSTANCE_ID,
        env: env.NODE_ENV,
      },
      timestamp: pino.stdTimeFunctions.isoTime,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "password",
          "passwordHash",
          "token",
        ],
        censor: "[REDACTED]",
      },
    });
  }
  return cachedLogger;
}

export function createChildLogger(bindings: Record<string, unknown>): Logger {
  return getLogger().child(bindings);
}
