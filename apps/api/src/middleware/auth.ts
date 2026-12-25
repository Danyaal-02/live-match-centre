import type { NextFunction, Request, Response } from "express";
import { extractBearerToken, signAuthToken, verifyAuthToken } from "../utils/crypto";
import { AppError } from "../utils/errors";

export { signAuthToken, verifyAuthToken };
export type { AuthUser } from "../types";

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next(new AppError(401, "Authentication required", "UNAUTHORIZED"));
    return;
  }

  try {
    req.authUser = verifyAuthToken(token);
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError(401, "Invalid or expired authentication token", "UNAUTHORIZED"));
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next();
    return;
  }

  try {
    req.authUser = verifyAuthToken(token);
  } catch {
    // Ignore invalid token for optional auth endpoints
  }
  next();
}
