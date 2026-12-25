import cors from "cors";
import express from "express";
import helmet from "helmet";
import { getEnv } from "./config/env";
import { AppError, errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { createGlobalRateLimiter } from "./middleware/rateLimit";
import { createRequestLogger, propagateRequestId } from "./middleware/requestId";
import { createAskRouter, type AskRouterDeps } from "./routes/ask";
import { authRouter } from "./routes/auth";
import { createChatRouter, type ChatRouterDeps } from "./routes/chat";
import { healthRouter } from "./routes/health";
import { createMatchesRouter, type MatchesRouterDeps } from "./routes/matches";
import { createPredictionsRouter, type PredictionsRouterDeps } from "./routes/predictions";
import { createSimulateRouter, type SimulateRouterDeps } from "./routes/simulate";

export interface AppOptions {
  matches?: MatchesRouterDeps;
  simulate?: SimulateRouterDeps;
  predictions?: PredictionsRouterDeps;
  chat?: ChatRouterDeps;
  ask?: AskRouterDeps;
}

export function createApp(options: AppOptions = {}) {
  const env = getEnv();
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(createRequestLogger());
  app.use(propagateRequestId);
  app.use(helmet());

  app.use(
    cors({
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
    }),
  );

  app.use(express.json({ limit: "100kb" }));
  app.use(createGlobalRateLimiter());

  app.use("/api", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/matches", createMatchesRouter(options.matches));
  app.use("/api/matches", createPredictionsRouter(options.predictions));
  app.use("/api/matches", createChatRouter(options.chat));
  app.use("/api/matches", createAskRouter(options.ask));
  app.use("/api/matches", createSimulateRouter(options.simulate));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
