import "dotenv/config";
import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  ALLOWED_HOSTS: z.string().default(""),
  EVAL_TOKEN_SECRET: z.string().optional(),
  EVAL_USER_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(48),
  DEV_FIXED_IST_HOUR: z.string().optional(),
  ENFORCE_OPEN_HOURS: z.enum(["true", "false"]).default("false"),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function getAllowedCorsOrigins(): string[] {
  const raw = getEnv().CORS_ORIGIN;
  return raw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

export function getAllowedHosts(): string[] {
  const raw = getEnv().ALLOWED_HOSTS;
  return raw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}
