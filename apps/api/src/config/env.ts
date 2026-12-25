import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4001),
  INSTANCE_ID: z.string().trim().min(1).default("api-1"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),

  MONGODB_URI: z
    .string()
    .trim()
    .min(1, "MONGODB_URI is required")
    .refine(
      (value) => value.startsWith("mongodb://") || value.startsWith("mongodb+srv://"),
      "MONGODB_URI must start with mongodb:// or mongodb+srv://",
    ),
  REDIS_URL: z
    .string()
    .trim()
    .min(1, "REDIS_URL is required")
    .refine(
      (value) => value.startsWith("redis://") || value.startsWith("rediss://"),
      "REDIS_URL must start with redis:// or rediss://",
    ),

  CORS_ORIGINS: z
    .string()
    .trim()
    .min(1, "CORS_ORIGINS must contain at least one allowed origin")
    .transform((raw) =>
      raw
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .refine((origins) => origins.length > 0, "CORS_ORIGINS must contain at least one origin")
    .refine(
      (origins) => origins.every((origin) => origin !== "*"),
      "CORS_ORIGINS must be an explicit allowlist and cannot contain '*'",
    ),

  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_ISSUER: z.string().trim().min(1).default("krikbuzz-live-api"),
  JWT_AUDIENCE: z.string().trim().min(1).default("krikbuzz-live-client"),
  JWT_EXPIRES_IN: z.string().trim().min(1).default("1h"),
  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(12).default(12),

  GLOBAL_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  GLOBAL_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),

  ADMIN_NAME: z.string().trim().min(1).default("Krikbuzz Admin"),
  ADMIN_EMAIL: z
    .string()
    .trim()
    .email("ADMIN_EMAIL must be a valid email address")
    .transform((email) => email.toLowerCase()),
  ADMIN_PASSWORD: z.string().min(8, "ADMIN_PASSWORD must be at least 8 characters"),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "ENV"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }
  return parsed.data;
}

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}
