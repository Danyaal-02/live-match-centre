import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { getEnv } from "../config/env";
import type { UserRole } from "../models/User";
import { AppError } from "./errorHandler";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

declare module "express-serve-static-core" {
  interface Request {
    authUser?: AuthUser;
  }
}

interface TokenPayload extends jwt.JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

export function signAuthToken(user: AuthUser): string {
  const env = getEnv();
  return jwt.sign(
    {
      email: user.email,
      name: user.name,
      role: user.role,
    },
    env.JWT_SECRET,
    {
      algorithm: "HS256",
      subject: user.id,
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      expiresIn: env.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
    },
  );
}

export function verifyAuthToken(token: string): AuthUser {
  const env = getEnv();
  const decoded = jwt.verify(token, env.JWT_SECRET, {
    algorithms: ["HS256"],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  }) as TokenPayload;

  if (
    typeof decoded.sub !== "string" ||
    typeof decoded.email !== "string" ||
    typeof decoded.name !== "string" ||
    (decoded.role !== "fan" && decoded.role !== "admin")
  ) {
    throw new AppError(401, "Invalid authentication token", "UNAUTHORIZED");
  }

  return {
    id: decoded.sub,
    email: decoded.email,
    name: decoded.name,
    role: decoded.role,
  };
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }
  const token = header.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}

export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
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
  const token = extractBearerToken(req);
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
