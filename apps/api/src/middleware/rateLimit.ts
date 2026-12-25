import rateLimit from "express-rate-limit";
import { getEnv } from "../config/env";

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
    handler(_req, res) {
      res.status(429).json({
        error: "Too many requests, please try again later",
        code: "RATE_LIMITED",
      });
    },
  });
}
