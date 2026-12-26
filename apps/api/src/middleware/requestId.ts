import type { NextFunction, Request, Response } from "express";
import pinoHttp from "pino-http";
import { CORRELATION_ID_HEADER, REQUEST_ID_HEADER } from "../config/constants";
import { getLogger } from "../config/logger";
import { randomId } from "../utils/crypto";

export { REQUEST_ID_HEADER, CORRELATION_ID_HEADER };

export function createRequestLogger() {
  return pinoHttp({
    logger: getLogger(),
    genReqId(req, res) {
      const incoming = req.headers[REQUEST_ID_HEADER] ?? req.headers[CORRELATION_ID_HEADER];
      const rawId = Array.isArray(incoming) ? incoming[0] : incoming;
      const id =
        typeof rawId === "string" && rawId.trim().length > 0 && rawId.trim().length <= 128
          ? rawId.trim()
          : randomId();
      res.setHeader(REQUEST_ID_HEADER, id);
      res.setHeader(CORRELATION_ID_HEADER, id);
      return id;
    },
    customLogLevel(req, res, err) {
      if (err || res.statusCode >= 500) {
        return "error";
      }
      if (req.url === "/api/health" || req.url === "/api/ready") {
        return "debug";
      }
      if (res.statusCode >= 400) {
        return "warn";
      }
      return "info";
    },
    customProps(req) {
      return {
        requestId: req.id,
        correlationId: req.id,
      };
    },
  });
}

export function propagateRequestId(req: Request, res: Response, next: NextFunction): void {
  const id = String(req.id ?? randomId());
  if (!res.getHeader(REQUEST_ID_HEADER)) {
    res.setHeader(REQUEST_ID_HEADER, id);
  }
  if (!res.getHeader(CORRELATION_ID_HEADER)) {
    res.setHeader(CORRELATION_ID_HEADER, id);
  }
  next();
}
