import { z } from 'zod';
import { config } from 'dotenv';

// Load .env file only in non-production (production uses real env vars)
if (process.env.NODE_ENV !== 'production') {
  config();
}

// Render's dashboard can save a variable with an empty value; treat that as unset.
const optional = (schema) =>
  z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema.optional());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  // Number of reverse-proxy hops in front of the app (see BACKEND.md, "Client IP").
  TRUST_PROXY_HOPS: optional(z.coerce.number().int().min(0).max(5)),
  // reCAPTCHA (Google Cloud). off | monitor | enforce. Defaults: enforce in production, off elsewhere.
  RECAPTCHA_MODE: optional(z.enum(['off', 'monitor', 'enforce'])),
  RECAPTCHA_PROJECT_ID: optional(z.string().trim().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/, 'RECAPTCHA_PROJECT_ID must be a Google Cloud project ID')),
  RECAPTCHA_API_KEY: optional(z.string().trim().min(20)),
  RECAPTCHA_SITE_KEY: optional(z.string().trim().min(20)),
  RECAPTCHA_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.5),
  RECAPTCHA_ALLOWED_HOSTNAMES: optional(z.string().trim()),
  RECAPTCHA_TIMEOUT_MS: z.coerce.number().int().min(1000).max(15000).default(5000),
  CONTACT_MIN_FILL_MS: z.coerce.number().int().min(0).max(60000).default(3000),
  PORT: z.coerce.number().int().positive().default(5000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173,http://localhost:5174,https://www.bixihomes.com,https://bixihomes.com'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('1h'),
  ADMIN_EMAIL: z.string().email(),
  ADMIN_PASSWORD_HASH: z.string().min(1),
  RESEND_API_KEY: z.string().startsWith('re_', 'RESEND_API_KEY must start with re_'),
  RESEND_FROM_EMAIL: z.string().email(),
  CONTACT_EMAIL_TO: z.string().email(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const parseCorsOrigins = (rawOrigins) => {
  const origins = rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (origins.length === 0) {
    throw new Error('CORS_ORIGIN must contain at least one origin');
  }

  origins.forEach((origin) => {
    try {
      // Validate URL format for each origin entry.
      // eslint-disable-next-line no-new
      new URL(origin);
    } catch {
      throw new Error(`Invalid CORS origin: ${origin}`);
    }
  });

  return origins;
};

const isProduction = parsed.data.NODE_ENV === 'production';
const recaptchaMode = parsed.data.RECAPTCHA_MODE ?? (isProduction ? 'enforce' : 'off');

// Fail fast: a production server must never start with bot protection silently
// disabled because a variable is missing. On Render a failed start leaves the
// previous deploy serving traffic, so the live form keeps working.
if (recaptchaMode !== 'off') {
  const missing = ['RECAPTCHA_PROJECT_ID', 'RECAPTCHA_API_KEY', 'RECAPTCHA_SITE_KEY'].filter(
    (name) => !parsed.data[name]
  );
  if (missing.length > 0) {
    console.error(
      `❌ RECAPTCHA_MODE is "${recaptchaMode}" but ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set. ` +
        'Set them, or set RECAPTCHA_MODE=off explicitly.'
    );
    process.exit(1);
  }
}

if (isProduction && recaptchaMode !== 'enforce') {
  console.warn(`⚠️  RECAPTCHA_MODE is "${recaptchaMode}" in production: low-score or failed checks are NOT blocked.`);
}

const parseHostnames = (raw) =>
  raw
    .split(',')
    .map((hostname) => hostname.trim().toLowerCase())
    .filter(Boolean);

const env = Object.freeze({
  ...parsed.data,
  CORS_ORIGINS: parseCorsOrigins(parsed.data.CORS_ORIGIN),
  // Production default (2) was measured on Render: Cloudflare -> Render proxy -> app.
  TRUST_PROXY_HOPS: parsed.data.TRUST_PROXY_HOPS ?? (isProduction ? 2 : 0),
  RECAPTCHA_MODE: recaptchaMode,
  RECAPTCHA_ALLOWED_HOSTNAMES: parseHostnames(
    parsed.data.RECAPTCHA_ALLOWED_HOSTNAMES ??
      (isProduction ? 'www.bixihomes.com,bixihomes.com' : 'localhost,127.0.0.1')
  ),
});

export default env;
