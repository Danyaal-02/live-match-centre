import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { getEnv } from "../config/env";
import type { UserRole } from "../models/User";
import type { AuthUser } from "../types";
import { AppError } from "./errors";

interface TokenPayload extends jwt.JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
}

export function randomId(): string {
  return crypto.randomUUID();
}

export async function hashPassword(password: string, rounds = getEnv().BCRYPT_ROUNDS): Promise<string> {
  return bcrypt.hash(password, rounds);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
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

export function extractBearerToken(authorizationHeader?: string): string | null {
  if (!authorizationHeader || !authorizationHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authorizationHeader.slice("Bearer ".length).trim();
  return token.length > 0 ? token : null;
}
