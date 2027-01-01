import { z } from 'zod'
import { resolveAdminOrigin } from './lib/admin-origin'
import { loadLocalEnvFile } from './lib/repo-root'
import { kekProblems } from './pii/kek-format'
import { localCredentialProblems } from './storage/local'

// Local runs read the repo-root .env. In production the host injects variables and no file is read.
if (process.env.NODE_ENV !== 'production') loadLocalEnvFile(import.meta.dirname)

const onOff = z.enum(['on', 'off'])
/** A bare host name: labels of letters, digits and hyphens, at least one dot, no scheme or port. */
const CHECKOUT_HOST = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
// An empty line in .env (KEY=) means "not set".
const optionalText = z
  .string()
  .optional()
  .transform((v) => (v?.trim() ? v.trim() : undefined))

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  WEB_ORIGIN: z.url(),
  /**
   * The Vento console's own host (decision 0067). Required in production; outside it, unset means
   * `http://localhost:5174` (lib/admin-origin.ts), so a local .env without it keeps working.
   */
  ADMIN_ORIGIN: optionalText.pipe(z.url().optional()),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, { message: 'Use at least 32 random characters (openssl rand -base64 32)' }),
  EMAIL_TRANSPORT: z.enum(['dev', 'memory']).default('dev'),
  EMAIL_FROM: z.string().min(3).default('Vento Real Estate <no-reply@localhost>'),
  EMAIL_DEV_DIR: z.string().min(1).default('.mail'),
  AUTH_RATE_LIMIT: onOff.default('on'),
  /**
   * e2e only: lets the `x-vento-test-now` header set a request's clock (lib/test-clock.ts).
   * Refused in production and against a database that isn't local.
   */
  TEST_CLOCK_HEADER: onOff.default('off'),
  TRUSTED_IP_HEADER: optionalText.transform((v) => v?.toLowerCase()),
  /** Proxies in front of the API that append to TRUSTED_IP_HEADER; the client is that many from the right. */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),
  SEED_PASSWORD: optionalText,
  /** Seconds between reloads of the feature snapshot; changes reach every server within this. */
  FEATURE_SNAPSHOT_REFRESH_SECONDS: z.coerce.number().int().min(1).max(30).default(10),
  /**
   * DB-IP "IP to City Lite" (MMDB) for approximate places on My security (decision 0020).
   * Unset or missing file: no place is shown; sign-in works the same.
   */
  GEOIP_DB_PATH: optionalText,
  /** Break-glass changes are emailed here when no other super-admin can be told (audit M2). */
  SECURITY_ALERT_EMAIL: optionalText.pipe(z.email().optional()),
  /** "Talk to Vento Real Estate" for owners. Required in production. */
  SUPPORT_EMAIL: optionalText.pipe(z.email().optional()),
  /**
   * Private file storage (decision 0025). `s3`: any S3-compatible bucket (local container from
   * `pnpm db:up`; R2 or S3 in production). `memory`: tests only, refused in production. Locally
   * every S3_* value has a default matching the container (storage/index.ts).
   */
  STORAGE_DRIVER: z.enum(['s3', 'memory']).default('s3'),
  /** Empty: the local container outside production; AWS's own endpoint in production. */
  S3_ENDPOINT: optionalText.pipe(z.url({ protocol: /^https?$/ }).optional()),
  S3_REGION: optionalText,
  S3_BUCKET: optionalText,
  S3_ACCESS_KEY_ID: optionalText,
  S3_SECRET_ACCESS_KEY: optionalText,
  /** `true` for MinIO and most S3-compatible stores; R2 and AWS work either way. */
  S3_FORCE_PATH_STYLE: optionalText.pipe(z.enum(['true', 'false']).optional()),
  /**
   * Map tiles for land screens (decision 0029): raster URL templates with {z}/{x}/{y}, light and
   * dark, and the attribution the provider requires. The browser asks the provider directly
   * (no proxy); domain authentication means no key here. Empty: no tiles (development and CI),
   * and the map still draws boundaries on a plain grid.
   */
  MAP_TILES_LIGHT_URL: optionalText.pipe(z.url({ protocol: /^https$/ }).optional()),
  MAP_TILES_DARK_URL: optionalText.pipe(z.url({ protocol: /^https$/ }).optional()),
  MAP_TILES_ATTRIBUTION: optionalText,
  /**
   * Key-encryption keys for personal ID numbers (decision 0041): "k2:<base64>,k1:<base64>", the
   * first current. Required in production; outside it, unset means the local placeholder.
   */
  PII_KEKS: optionalText,
  /**
   * Ask (decision 0069): the Claude API key, server only. Empty: outside production Ask answers
   * from its scripted mock (tests and e2e always run that way); in production every question
   * fails as `no_model` with the try-again reply, and the rest of the app works.
   */
  ANTHROPIC_API_KEY: optionalText,
  /** Ask's model, configuration not code (ai-features: cheaper where tested). No date suffixes. */
  ASK_VENTO_MODEL: optionalText.pipe(
    z
      .string()
      .regex(/^claude-[a-z]+(-\d{1,2})+$/, {
        message: 'Use a Claude model ID, e.g. claude-haiku-5-5',
      })
      .default('claude-haiku-5-5'),
  ),
  /** What Ask gives for "How do I contact support?". All empty: "Contact the Vento Real Estate team." */
  ASK_VENTO_SUPPORT_EMAIL: optionalText.pipe(z.email().optional()),
  ASK_VENTO_SUPPORT_PHONE: optionalText,
  ASK_VENTO_SUPPORT_WHATSAPP: optionalText.pipe(
    z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/, { message: 'Use E.164, e.g. +2348012345678' })
      .optional(),
  ),
  SUPPORT_WHATSAPP: optionalText.pipe(
    z
      .string()
      .regex(/^\+[1-9]\d{7,14}$/, { message: 'Use E.164, e.g. +2348012345678' })
      .optional(),
  ),
  /**
   * Which Paystack the app talks to (decision 0087): `http` is api.paystack.co, `fake` an
   * in-process stand-in. Unset: `http` in production, `fake` everywhere else. `fake` is refused
   * in production. No Paystack key ever goes here: each company's key is on its connection.
   */
  PAYSTACK_TRANSPORT: optionalText.pipe(z.enum(['http', 'fake']).optional()),
  /** `on` only in production: elsewhere a `sk_live_` key is refused before any call (0087). */
  PAYSTACK_LIVE_KEYS: onOff.default('off'),
  /**
   * Three ways to get paid B3b (security review S-M3): `on` lets a buyer attach a bank receipt to
   * "I've sent it", on top of the `finance.transfer_proof` flag. Set it only once uploads are
   * virus-scanned; off (the default), no file field is drawn and a file is refused whatever the
   * flag says.
   */
  TRANSFER_PROOF_UPLOADS: onOff.default('off'),
  /**
   * Finance slice 12 (decision 0090): the hosts a card payment link may send a buyer to, from
   * Paystack's Initialize (comma-separated; https only). Anything else is refused: no open redirect.
   */
  PAYSTACK_CHECKOUT_HOSTS: optionalText.pipe(
    z
      .string()
      .default('checkout.paystack.com')
      .transform((v) => v.split(',').map((h) => h.trim().toLowerCase()))
      .refine((hosts) => hosts.every((h) => CHECKOUT_HOST.test(h)), {
        message: 'Each host is a bare domain name, comma-separated (e.g. checkout.paystack.com)',
      }),
  ),
})

export type Env = Omit<z.infer<typeof envSchema>, 'ADMIN_ORIGIN' | 'PAYSTACK_TRANSPORT'> & {
  ADMIN_ORIGIN: string
  PAYSTACK_TRANSPORT: 'http' | 'fake'
}

// Fail fast at startup with a readable list instead of failing later on first use.
const parsed = envSchema.safeParse(process.env)
if (!parsed.success) {
  const problems = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`)
  console.error(`Invalid environment variables (see .env.example):\n${problems.join('\n')}`)
  process.exit(1)
}

// Passkeys (WebAuthn) need a secure context; browsers only exempt localhost (decision 0019).
if (
  parsed.data.NODE_ENV === 'production' &&
  new URL(parsed.data.WEB_ORIGIN).protocol !== 'https:'
) {
  console.error('Invalid environment variables (see .env.example):\n  - WEB_ORIGIN: Use https://')
  process.exit(1)
}

const adminOrigin = resolveAdminOrigin(parsed.data)
if (adminOrigin.problem !== undefined) {
  console.error(`Invalid environment variables (see .env.example):\n  - ${adminOrigin.problem}`)
  process.exit(1)
}

// Behind the reverse proxy every request comes from the proxy's address: without the header,
// every per-IP limit (sign-in, the public price sheet) would be one limit shared by everyone.
if (parsed.data.NODE_ENV === 'production' && !parsed.data.TRUSTED_IP_HEADER) {
  console.error(
    'Invalid environment variables (see .env.example):\n  - TRUSTED_IP_HEADER: Required in production',
  )
  process.exit(1)
}

if (parsed.data.NODE_ENV === 'production' && !parsed.data.SUPPORT_EMAIL) {
  console.error('Invalid environment variables (see .env.example):\n  - SUPPORT_EMAIL: Required')
  process.exit(1)
}

// Paystack (decision 0087): production talks to the real API only, never to the fake.
const paystackTransport =
  parsed.data.PAYSTACK_TRANSPORT ?? (parsed.data.NODE_ENV === 'production' ? 'http' : 'fake')
if (parsed.data.NODE_ENV === 'production' && paystackTransport === 'fake') {
  console.error(
    'Invalid environment variables (see .env.example):\n  - PAYSTACK_TRANSPORT: Use http in production; fake is for development and tests',
  )
  process.exit(1)
}

// Files in memory vanish on restart, and a production bucket must be named, never defaulted.
if (parsed.data.NODE_ENV === 'production') {
  const d = parsed.data
  const missing =
    d.STORAGE_DRIVER === 'memory'
      ? ['STORAGE_DRIVER: Use s3; memory is for tests only']
      : (['S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const)
          .filter((k) => !d[k])
          .map((k) => `${k}: Required`)
  if (d.S3_ENDPOINT && !d.S3_ENDPOINT.startsWith('https://'))
    missing.push('S3_ENDPOINT: Use https://')
  if (d.STORAGE_DRIVER === 's3') missing.push(...localCredentialProblems(d))
  if (missing.length > 0) {
    console.error(
      `Invalid environment variables (see .env.example):\n${missing.map((m) => `  - ${m}`).join('\n')}`,
    )
    process.exit(1)
  }
}

// Personal ID numbers can't be stored or read without a real key in production (decision 0041).
{
  const problems = kekProblems(parsed.data.PII_KEKS, parsed.data.NODE_ENV === 'production')
  if (problems.length > 0) {
    console.error(
      `Invalid environment variables (see .env.example):\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    )
    process.exit(1)
  }
}

// Tiles come as a set: a light URL without its dark twin or attribution would break the
// provider's terms (attribution) or dark mode.
{
  const d = parsed.data
  const tileKeys = ['MAP_TILES_LIGHT_URL', 'MAP_TILES_DARK_URL', 'MAP_TILES_ATTRIBUTION'] as const
  const set = tileKeys.filter((k) => d[k])
  if (set.length > 0 && set.length < tileKeys.length) {
    const missing = tileKeys
      .filter((k) => !d[k])
      .map((k) => `  - ${k}: Required with the other MAP_TILES_* values`)
    console.error(`Invalid environment variables (see .env.example):\n${missing.join('\n')}`)
    process.exit(1)
  }
}

export const env: Env = {
  ...parsed.data,
  ADMIN_ORIGIN: adminOrigin.origin,
  PAYSTACK_TRANSPORT: paystackTransport,
}

/** The map's tiles from configuration, or null when none are set (decision 0029). */
export function mapTilesConfig(): {
  light: string
  dark: string
  attribution: string
  maxZoom: number
} | null {
  const {
    MAP_TILES_LIGHT_URL: light,
    MAP_TILES_DARK_URL: dark,
    MAP_TILES_ATTRIBUTION: attribution,
  } = env
  if (!light || !dark || !attribution) return null
  // Raster providers serve street detail to zoom 20; beacon labels show from 17.
  return { light, dark, attribution, maxZoom: 20 }
}

/** Where "Talk to Vento Real Estate" goes. */
export function supportContact(): { email: string; whatsapp: string | null } {
  return { email: env.SUPPORT_EMAIL ?? 'support@localhost', whatsapp: env.SUPPORT_WHATSAPP ?? null }
}
