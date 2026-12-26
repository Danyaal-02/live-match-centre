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

  SIMULATOR_ENABLED: z.preprocess((value) => {
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      const normalized = value.trim().toLowerCase();
      if (normalized === "true" || normalized === "1") return true;
      if (normalized === "false" || normalized === "0") return false;
    }
    return value;
  }, z.boolean().default(true)),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(100).max(60_000).default(3_000),
  SIMULATOR_LOCK_TTL_MS: z.coerce.number().int().min(1_000).max(60_000).default(5_000),
  SIMULATOR_OVERS_PER_INNINGS: z.coerce.number().int().min(1).max(50).default(20),

  WS_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000),
  WS_MAX_BUFFER_SIZE: z.coerce.number().int().min(10).max(5_000).default(200),

  CHAT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(10_000),

  AI_PROVIDER: z.enum(["gemini", "groq", "fallback"]).default("fallback"),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().min(1).default("gemini-3.5-flash-lite"),
  GROQ_API_KEY: z.string().trim().optional(),
  GROQ_MODEL: z.string().trim().min(1).default("openai/gpt-oss-20b"),
  AI_MODERATION_TIMEOUT_MS: z.coerce.number().int().min(100).max(10_000).default(2_500),
  AI_TIMEOUT_MS: z.coerce.number().int().min(100).max(15_000).default(5_000),
  AI_CIRCUIT_BREAKER_THRESHOLD: z.coerce.number().int().min(1).max(20).default(3),
  AI_CIRCUIT_BREAKER_COOLDOWN_MS: z.coerce.number().int().min(1_000).max(300_000).default(30_000),
  AI_COMMENTARY_QUEUE_MAX: z.coerce.number().int().min(1).max(500).default(50),

  VAPID_PUBLIC_KEY: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().optional(),
  ),
  VAPID_PRIVATE_KEY: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().optional(),
  ),
  VAPID_SUBJECT: z.string().trim().min(1).default("mailto:admin@krikbuzz.local"),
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
