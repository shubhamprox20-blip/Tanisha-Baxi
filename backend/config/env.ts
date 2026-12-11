import dotenv from "dotenv";

dotenv.config();

/** Read an optional env var with a fallback default. */
function optional(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

const NODE_ENV = optional("NODE_ENV", "development");
const isProd = NODE_ENV === "production";

export const env = {
  nodeEnv: NODE_ENV,
  isProd,
  port: Number(optional("PORT", "3000")),
  clientOrigin: optional("CLIENT_ORIGIN", "http://localhost:3000"),

  jwtSecret: optional("JWT_SECRET", "tb-dev-secret-change-in-prod"),
  jwtExpiresIn: optional("JWT_EXPIRES_IN", "7d"),
  cookieSecure: optional("COOKIE_SECURE", isProd ? "true" : "false") === "true",

  // Postgres connection string (optional; falls back to in-memory store when unset).
  databaseUrl: optional("DATABASE_URL", ""),
  dbSslRejectUnauthorized:
    optional("DB_SSL_REJECT_UNAUTHORIZED", "true") === "true",
  dbPoolMax: Number(optional("DB_POOL_MAX", "10")),

  razorpay: {
    keyId: optional("RAZORPAY_KEY_ID", "").trim(),
    keySecret: optional("RAZORPAY_KEY_SECRET", "").trim(),
    webhookSecret: optional("RAZORPAY_WEBHOOK_SECRET", "").trim(),
    maxOrderPaise: Number(optional("RAZORPAY_MAX_ORDER_PAISE", "50000000")),
  },

  cloudflare: {
    accountId: optional("CLOUDFLARE_ACCOUNT_ID", "").trim(),
    accessKeyId: optional("CLOUDFLARE_R2_ACCESS_KEY_ID", "").trim(),
    secretAccessKey: optional("CLOUDFLARE_R2_SECRET_ACCESS_KEY", "").trim(),
    bucket: optional("CLOUDFLARE_R2_BUCKET", "").trim(),
    publicUrl: optional("CLOUDFLARE_R2_PUBLIC_URL", "")
      .trim()
      .replace(/\/+$/, ""),
  },

  upload: {
    maxBytes: Number(optional("MAX_UPLOAD_BYTES", "10485760")),
  },
  seed: {
    adminEmail: optional("SEED_ADMIN_EMAIL", "admin@taneshabaxi.com"),
    adminPassword: optional("SEED_ADMIN_PASSWORD", "change-me-strong"),
  },
} as const;

/** True when Razorpay credentials are present; payment routes guard on this. */
export const razorpayConfigured = Boolean(
  env.razorpay.keyId && env.razorpay.keySecret,
);

/** True when Cloudflare R2 credentials and bucket are configured. */
export const cloudflareConfigured = Boolean(
  env.cloudflare.accountId &&
  env.cloudflare.accessKeyId &&
  env.cloudflare.secretAccessKey &&
  env.cloudflare.bucket,
);
