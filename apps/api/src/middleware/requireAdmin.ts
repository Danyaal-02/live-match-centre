import type { NextFunction, Request, Response } from "express";
import { AppError } from "../utils/errors";

export function requireAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.authUser) {
    next(new AppError(401, "Authentication required", "UNAUTHORIZED"));
    return;
  }
  if (req.authUser.role !== "admin") {
    next(new AppError(403, "Admin privileges required", "FORBIDDEN"));
    return;
  }
  next();
}
