import express from "express";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { createRequestLogger, propagateRequestId } from "./middleware/requestId";
import {
  createCorsMiddleware,
  createGlobalRateLimiter,
  createHelmetMiddleware,
} from "./middleware/security";
import { createApiRouter, type ApiRoutesOptions } from "./routes";

export type AppOptions = ApiRoutesOptions;

export function createApp(options: AppOptions = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(createRequestLogger());
  app.use(propagateRequestId);
  app.use(createHelmetMiddleware());
  app.use(createCorsMiddleware());
  app.use(express.json({ limit: "100kb" }));
  app.use(createGlobalRateLimiter());

  app.use("/api", createApiRouter(options));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
