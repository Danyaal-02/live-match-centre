import cors from "cors";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { getEnv } from "../config/env";
import { AppError } from "../utils/errors";

export function createHelmetMiddleware() {
  return helmet();
}

export function createCorsMiddleware() {
  const env = getEnv();
  return cors({
    origin(origin, callback) {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (env.CORS_ORIGINS.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new AppError(403, "Origin not allowed by CORS", "CORS_FORBIDDEN"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Request-Id", "X-Correlation-Id"],
  });
}

export function createGlobalRateLimiter() {
  const env = getEnv();
  return rateLimit({
    windowMs: env.GLOBAL_RATE_LIMIT_WINDOW_MS,
    max: env.GLOBAL_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    skip(req) {
      return req.path === "/api/health" || req.path === "/api/ready";
    },
    handler(req, res) {
      const retryAfterSeconds = Math.max(1, Math.ceil(env.GLOBAL_RATE_LIMIT_WINDOW_MS / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({
        error: "Too many requests, please try again later",
        code: "RATE_LIMITED",
        ...(req.id ? { requestId: String(req.id) } : {}),
      });
    },
  });
}
