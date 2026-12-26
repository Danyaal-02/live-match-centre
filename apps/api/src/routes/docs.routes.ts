import { Router, type RequestHandler } from "express";
import swaggerUi from "swagger-ui-express";
import { getEnv } from "../config/env";
import { getOpenApiDocument } from "../config/openapi";

export interface DocsRouterDeps {
  isProduction?: () => boolean;
}

export function createDocsRouter(deps: DocsRouterDeps = {}) {
  const router = Router();
  const isProd = deps.isProduction ?? (() => getEnv().NODE_ENV === "production");

  const guardDocsInProd: RequestHandler = (_req, res, next) => {
    if (isProd()) {
      res.status(404).json({ error: "API docs disabled in production", code: "NOT_FOUND" });
      return;
    }
    next();
  };

  router.get("/docs.json", guardDocsInProd, (_req, res) => {
    res.status(200).json(getOpenApiDocument());
  });

  const docsCsp: RequestHandler = (_req, res, next) => {
    // Swagger UI requires inline scripts/styles on its own HTML page only.
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
    );
    next();
  };

  router.use("/docs", guardDocsInProd, docsCsp, swaggerUi.serve, swaggerUi.setup(getOpenApiDocument()));

  return router;
}
