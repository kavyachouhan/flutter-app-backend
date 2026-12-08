/**
 * The only module allowed to read `process.env` (enforced by lint).
 *
 * Every tunable is required: there are no in-code defaults, so a value can
 * only come from the environment and a missing one stops the process at boot
 * instead of silently falling back to a number nobody chose.
 *
 * Files are loaded by Node itself (`--env-file`, see package.json scripts);
 * production injects variables and loads no file.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

// An unset variable in a .env file arrives as '', and `z.coerce.number()`
// turns '' into 0 — which would satisfy "non-negative" and hide the omission.
const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const required = <T extends z.ZodTypeAny>(schema: T) => z.preprocess(blankToUndefined, schema);
const optional = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(blankToUndefined, schema.optional());

// `Boolean('false') === true`, so booleans accept an explicit vocabulary only.
const bool = z.enum(['true', 'false']).transform((value) => value === 'true');
const int = z.coerce.number().int();
const positiveInt = int.positive();
const nonNegativeInt = int.nonnegative();
const port = int.min(1).max(65_535);

const csv = z.string().transform((value) => [
  ...new Set(
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  ),
]);

const csvNumbers = csv.pipe(z.array(z.coerce.number().finite().nonnegative()).nonempty());

const postgresUrl = z
  .string()
  .url()
  .refine((value) => /^postgres(ql)?:\/\//.test(value), 'must be a postgres:// connection string');

const envSchema = z.object({
  // --- Runtime --------------------------------------------------------------
  APP_ENV: required(z.enum(['development', 'production'])),
  NODE_ENV: required(z.enum(['development', 'test', 'production'])),
  SERVICE_NAME: required(z.string().min(1)),
  HOST: required(z.string().min(1)),
  PORT: required(port),
  PUBLIC_BASE_URL: required(z.string().url()),

  // --- Database (Supabase) --------------------------------------------------
  DATABASE_URL: required(postgresUrl),
  DATABASE_MIGRATION_URL: optional(postgresUrl),
  DATABASE_APP_ROLE_NAME: required(z.string().regex(/^[a-z_][a-z0-9_]*$/)),
  DATABASE_APP_ROLE_PASSWORD: optional(z.string().min(1)),
  DATABASE_SSL: required(bool),
  DATABASE_SSL_REJECT_UNAUTHORIZED: required(bool),
  // PEM of the CA that signs the pooler's certificate. Production must verify
  // the chain, and Node does not trust Supavisor's by default.
  DATABASE_SSL_CA: optional(z.string().min(1)),
  DATABASE_POOL_MAX: required(positiveInt),
  DATABASE_POOL_IDLE_TIMEOUT_MS: required(positiveInt),
  DATABASE_CONNECTION_TIMEOUT_MS: required(positiveInt),
  DATABASE_STATEMENT_TIMEOUT_MS: required(positiveInt),
  DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS: required(positiveInt),
  DATABASE_TRANSACTION_MAX_RETRIES: required(nonNegativeInt),
  DATABASE_RETRY_BASE_DELAY_MS: required(positiveInt),

  // --- Object storage (Supabase Storage) ------------------------------------
  // The bucket is private and the service-role key never leaves the server.
  // Clients receive short-lived signed URLs and upload directly, so no file
  // byte ever transits this API.
  SUPABASE_URL: required(z.string().url()),
  SUPABASE_SERVICE_ROLE_KEY: required(z.string().min(1)),
  SUPABASE_STORAGE_BUCKET: required(z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/)),
  STORAGE_UPLOAD_URL_TTL_SECONDS: required(positiveInt),
  STORAGE_DOWNLOAD_URL_TTL_SECONDS: required(positiveInt),
  STORAGE_MAX_UPLOAD_BYTES: required(positiveInt),
  STORAGE_REQUEST_TIMEOUT_MS: required(positiveInt),

  // --- Bulk import ----------------------------------------------------------
  // Ingest reads the file once; analyse and apply then advance in chunks, so
  // these bound one request's work, not the size of an import.
  // When the API purges businesses whose owners deleted them: "HH:MM" Indian
  // time, daily (default 02:00), or "off". See modules/account/purge-scheduler.ts.
  // Days between a business deletion request and the purge's deadline. The
  // Privacy Policy promises 30; never more.
  ACCOUNT_PURGE_WITHIN_DAYS: z.preprocess(blankToUndefined, positiveInt.max(30).default(30)),
  // How long the proof that a deletion was asked for and done is kept (ids and
  // dates only). At least a year; default three.
  ACCOUNT_DELETION_RECORD_RETENTION_DAYS: z.preprocess(
    blankToUndefined,
    positiveInt.min(365).default(1095),
  ),
  // IP addresses in the audit trail are cleared after this many days (CERT-In
  // asks for 180 days of logs; nothing needs them longer).
  AUDIT_IP_RETENTION_DAYS: z.preprocess(blankToUndefined, positiveInt.min(1).default(180)),
  ACCOUNT_PURGE_DAILY_AT: optional(
    z.string().regex(/^(off|([01]\d|2[0-3]):[0-5]\d)$/, 'must be HH:MM (24-hour) or off'),
  ),
  IMPORT_MAX_ROWS: required(positiveInt),
  IMPORT_ANALYSE_CHUNK_ROWS: required(positiveInt),
  IMPORT_APPLY_CHUNK_ROWS: required(positiveInt),
  // Bulk price revision works in chunks for the same reason the importer
  // does, plus one of its own: every repriced row republishes to every
  // device, so the write should not arrive as a single lock-held burst.
  PRICE_REVISION_ANALYSE_CHUNK_ROWS: required(positiveInt),
  PRICE_REVISION_APPLY_CHUNK_ROWS: required(positiveInt),

  // --- GST reconciliation ---------------------------------------------------
  // Matching tolerances, passed into the pure reconciler the way GST rates are
  // passed into the tax engine. They are judgement calls about other people's
  // data entry, not arithmetic, so support should be able to tune them for one
  // customer without a deploy.
  //
  // Paise of tax difference treated as equal. Two systems computing the same
  // invoice genuinely round differently, and a one-paisa discrepancy is not
  // worth a shopkeeper's attention.
  GSTR2B_TAX_TOLERANCE_PAISE: required(nonNegativeInt),
  // Days a supplier's invoice date may differ from ours and still match. A
  // date keyed a day out is common; a month out is a different invoice.
  GSTR2B_DATE_TOLERANCE_DAYS: required(nonNegativeInt),
  // Months either side of the 2B period to compare our own bills over. A bill
  // dated in March can appear in a supplier's April filing, and a strictly
  // period-bounded comparison reports that twice — as a gap in one month and
  // an unknown invoice in the next.
  GSTR2B_COMPARISON_MONTHS: required(nonNegativeInt),
  // How many historical bills one `prepare` call folds into the ITC register.
  // Idempotent, so it costs nothing once it has caught up.
  ITC_BACKFILL_CHUNK_ROWS: required(positiveInt),
  // After this long with no progress a job is abandoned and its upload purged.
  IMPORT_JOB_TTL_HOURS: required(positiveInt),

  // --- Redis ----------------------------------------------------------------
  REDIS_URL: required(z.string().min(1)),
  REDIS_KEY_PREFIX: required(z.string().min(1)),
  REDIS_CONNECT_TIMEOUT_MS: required(positiveInt),
  REDIS_COMMAND_TIMEOUT_MS: required(positiveInt),
  REDIS_MAX_RETRIES_PER_REQUEST: required(nonNegativeInt),
  REDIS_RECONNECT_STEP_MS: required(positiveInt),
  REDIS_RECONNECT_MAX_DELAY_MS: required(positiveInt),

  // --- Tokens ---------------------------------------------------------------
  // RFC 7518 §3.2: an HS256 key must be at least as long as the hash output.
  JWT_SECRET: required(z.string().min(32)),
  JWT_ISSUER: required(z.string().min(1)),
  JWT_AUDIENCE: required(z.string().min(1)),
  ACCESS_TOKEN_TTL_SECONDS: required(positiveInt),
  IDENTITY_TOKEN_TTL_SECONDS: required(positiveInt),
  REFRESH_TOKEN_TTL_DAYS: required(positiveInt),
  REFRESH_TOKEN_BYTES: required(positiveInt),
  REFRESH_TOKEN_REUSE_GRACE_SECONDS: required(nonNegativeInt),

  // --- OTP / SMS ------------------------------------------------------------
  OTP_HASH_SECRET: required(z.string().min(32)),
  OTP_LENGTH: required(positiveInt),
  OTP_TTL_SECONDS: required(positiveInt),
  OTP_MAX_ATTEMPTS: required(positiveInt),
  OTP_RESEND_COOLDOWN_SECONDS: required(positiveInt),
  PHONE_DEFAULT_COUNTRY_CODE: required(z.string().regex(/^[1-9]\d{0,2}$/)),
  PHONE_NATIONAL_NUMBER_LENGTH: required(positiveInt),

  // --- OTP delivery ---------------------------------------------------------
  // The vendor is expected to change; a provider is one file under
  // src/modules/auth/delivery/providers plus its own keys below. `console`
  // and `fake` never deliver and are refused in production.
  OTP_DELIVERY_PROVIDER: required(z.enum(['console', 'fake', 'twilio', 'msg91', 'twofactor'])),
  OTP_DELIVERY_TIMEOUT_MS: required(positiveInt),

  TWILIO_API_BASE_URL: optional(z.string().url()),
  TWILIO_ACCOUNT_SID: optional(z.string().min(1)),
  TWILIO_AUTH_TOKEN: optional(z.string().min(1)),
  TWILIO_SENDER_ID: optional(z.string().min(1)),
  TWILIO_OTP_MESSAGE_TEMPLATE: optional(z.string().includes('{code}')),

  MSG91_API_BASE_URL: optional(z.string().url()),
  MSG91_AUTH_KEY: optional(z.string().min(1)),
  MSG91_TEMPLATE_ID: optional(z.string().min(1)),

  // 2Factor.in. The key is a secret: it travels in the request path.
  TWOFACTOR_API_BASE_URL: optional(z.string().url()),
  TWOFACTOR_API_KEY: optional(z.string().min(1)),
  TWOFACTOR_OTP_TEMPLATE: optional(z.string().regex(/^[A-Za-z0-9_-]+$/)),

  // Demo switch (modules/auth/demo-otp.ts): true = no SMS, the code is 000000;
  // false = a real code by SMS. Refused in production.
  DEMO_OTP_ENABLED: optional(bool),

  // App-store review login (modules/auth/otp.ts): this one number signs in with this fixed code and
  // is never sent an SMS. Every other number is unaffected. Allowed in production: the reviewers of
  // the Play Store and App Store need a login that works without a phone. The phone is in stored form,
  // country code first (919999900123).
  REVIEW_LOGIN_PHONE: optional(z.string().regex(/^\d{8,15}$/)),
  REVIEW_LOGIN_CODE: optional(z.string().regex(/^\d+$/)),

  // Development-only; refused under APP_ENV=production.
  AUTH_DEV_BYPASS: required(bool),
  AUTH_DEV_FIXED_OTP: optional(z.string().regex(/^\d+$/)),

  // --- HTTP -----------------------------------------------------------------
  CORS_ALLOWED_ORIGINS: required(csv),
  CORS_MAX_AGE_SECONDS: required(nonNegativeInt),
  BODY_LIMIT: required(z.string().min(1)),
  TRUST_PROXY_HOPS: required(nonNegativeInt),
  COMPRESSION_THRESHOLD_BYTES: required(nonNegativeInt),
  HSTS_MAX_AGE_SECONDS: required(nonNegativeInt),
  HTTP_KEEP_ALIVE_TIMEOUT_MS: required(positiveInt),
  HTTP_HEADERS_TIMEOUT_MS: required(positiveInt),
  SHUTDOWN_TIMEOUT_MS: required(positiveInt),

  // --- Rate limiting --------------------------------------------------------
  RATE_LIMIT_API_POINTS: required(positiveInt),
  RATE_LIMIT_API_WINDOW_SECONDS: required(positiveInt),
  RATE_LIMIT_OTP_REQUEST_POINTS: required(positiveInt),
  RATE_LIMIT_OTP_REQUEST_WINDOW_SECONDS: required(positiveInt),
  RATE_LIMIT_OTP_VERIFY_POINTS: required(positiveInt),
  RATE_LIMIT_OTP_VERIFY_WINDOW_SECONDS: required(positiveInt),
  RATE_LIMIT_REFRESH_POINTS: required(positiveInt),
  RATE_LIMIT_REFRESH_WINDOW_SECONDS: required(positiveInt),
  // Per device, on /sync/* and number-block leases.
  RATE_LIMIT_SYNC_POINTS: required(positiveInt),
  RATE_LIMIT_SYNC_WINDOW_SECONDS: required(positiveInt),
  // Signing is cheap to call and expensive to abuse: each URL is a writable
  // handle on the bucket, so it gets its own budget rather than sharing the
  // general API allowance.
  RATE_LIMIT_UPLOAD_SIGN_POINTS: required(positiveInt),
  RATE_LIMIT_UPLOAD_SIGN_WINDOW_SECONDS: required(positiveInt),

  // --- Sync -----------------------------------------------------------------
  // Rows per pull page (the client keeps paging while hasMore is true).
  SYNC_PULL_MAX_CHANGES: required(positiveInt),
  // Operations per push batch; larger batches are rejected outright.
  SYNC_PUSH_MAX_OPERATIONS: required(positiveInt),
  // How long a pushed operation's idempotency key is remembered. A phone can hold an operation
  // offline for weeks, so this is long; after it lapses the entity ids and status guards still
  // make a repeat safe. Defaulted so an existing deployment keeps booting.
  SYNC_OPERATION_KEY_TTL_DAYS: z.preprocess(blankToUndefined, positiveInt.default(90)),
  // How many days of invoice lines (and the credit-note lines that return them) a device is sent,
  // so a return can be made offline against a bill from another phone. Older bills still return
  // online. Integer-only: it is written into the pull query.
  SYNC_RETURN_WINDOW_DAYS: z.preprocess(blankToUndefined, positiveInt.default(90)),
  // A pull tops up a device's block for a series when fewer numbers remain.
  SYNC_LEASE_TOPUP_THRESHOLD: required(positiveInt),
  // Days before a financial year ends at which next year's series are created
  // and pre-leased, so an offline device survives the rollover.
  SYNC_FY_ROLLOVER_LEAD_DAYS: required(positiveInt),

  // --- Pagination -----------------------------------------------------------
  PAGE_SIZE_DEFAULT: required(positiveInt),
  PAGE_SIZE_MAX: required(positiveInt),

  // --- GST / numbering ------------------------------------------------------
  // Rates and the document-number length are set by law and have changed
  // before, so they are configuration rather than constants.
  GST_ALLOWED_RATES: required(csvNumbers),
  DOCUMENT_NUMBER_MAX_LENGTH: required(positiveInt),
  DOCUMENT_SEQUENCE_MIN_HEADROOM: required(positiveInt),
  NUMBER_BLOCK_SIZE_DEFAULT: required(positiveInt),
  NUMBER_BLOCK_SIZE_MAX: required(positiveInt),
  NUMBER_BLOCK_TTL_HOURS: required(positiveInt),

  // --- Reports --------------------------------------------------------------
  // Which reports a plan includes is no longer configuration: each definition
  // in reports.registry.ts names the feature that unlocks it, and the plan
  // catalogue says which plans grant that feature. An id list in the
  // environment did not survive the jump from thirteen reports to thirty-eight.
  //
  // A window wider than this is refused rather than served slowly.
  REPORT_MAX_RANGE_DAYS: required(positiveInt),
  REPORT_MAX_ROWS: required(positiveInt),

  // --- Counter operations ---------------------------------------------------
  // Parked bills per counter. A cap exists because each one holds a draft in
  // the database and an unbounded list is unusable at the till anyway.
  HELD_BILL_MAX_PER_COUNTER: required(positiveInt),
  // Cash-up difference, in paise, above which the close is flagged.
  DAY_CLOSE_VARIANCE_WARN_PAISE: required(nonNegativeInt),

  // --- Tenant onboarding defaults -------------------------------------------
  TENANT_DEFAULT_LOCALE: required(z.string().min(1)),
  TENANT_DEFAULT_TIMEZONE: required(z.string().min(1)),
  TENANT_DEFAULT_CURRENCY_CODE: required(z.string().length(3)),
  TENANT_DEFAULT_CURRENCY_SYMBOL: required(z.string().min(1)),
  TENANT_DEFAULT_FY_START_MONTH: required(int.min(1).max(12)),
  TENANT_DEFAULT_ALLOW_NEGATIVE_STOCK: required(bool),
  TENANT_DEFAULT_PRICES_INCLUDE_TAX: required(bool),

  // --- Plans ----------------------------------------------------------------
  // Quotas and grants per plan live in src/modules/entitlements/plans.ts, so
  // the price list is one reviewable file rather than a spread of environment
  // variables that drift between deployments. A per-tenant override still goes
  // in subscriptions.features.
  //
  // Development-only; refused under APP_ENV=production. Grants every feature
  // and lifts every quota, so the whole paid surface is reachable without
  // seeding a subscription.
  PLAN_DEV_GRANT_ALL: required(bool),

  // --- OpenAPI --------------------------------------------------------------
  // Serves GET /v1/openapi.json and the Swagger UI at /v1/docs, unauthenticated.
  OPENAPI_ENABLED: required(bool),
  OPENAPI_TITLE: required(z.string().min(1)),
  // Base URL clients should call, as printed in the document's `servers`.
  OPENAPI_SERVER_URL: required(z.string().url()),

  // --- Observability --------------------------------------------------------
  LOG_LEVEL: required(z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])),
  LOG_PRETTY: required(bool),
  METRICS_ENABLED: required(bool),
  METRICS_PREFIX: required(z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/)),
  METRICS_LATENCY_BUCKETS_SECONDS: required(csvNumbers),
});

type RawEnv = z.infer<typeof envSchema>;

/**
 * Keys each OTP delivery provider needs. Checked in every environment, so
 * choosing a provider without configuring it fails at boot rather than on
 * the first sign-in attempt.
 */
const OTP_PROVIDER_REQUIRED_KEYS = {
  console: [],
  fake: [],
  twilio: [
    'TWILIO_API_BASE_URL',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_SENDER_ID',
    'TWILIO_OTP_MESSAGE_TEMPLATE',
  ],
  msg91: ['MSG91_API_BASE_URL', 'MSG91_AUTH_KEY', 'MSG91_TEMPLATE_ID'],
  twofactor: ['TWOFACTOR_API_KEY', 'TWOFACTOR_OTP_TEMPLATE'],
} as const satisfies Record<RawEnv['OTP_DELIVERY_PROVIDER'], readonly (keyof RawEnv)[]>;

/** Providers that only pretend to deliver. */
const NON_DELIVERING_OTP_PROVIDERS: readonly RawEnv['OTP_DELIVERY_PROVIDER'][] = [
  'console',
  'fake',
];

// Fragments that only appear in sample or test secrets.
const PLACEHOLDER_SECRET_FRAGMENTS = [
  'dev-only',
  'test-only',
  'change-me',
  'changeme',
  'placeholder',
  'insecure',
  'example',
];

// Supabase roles that bypass RLS or own the schema. Connecting the API as any
// of them silently disables every tenant-isolation policy.
const SUPABASE_PRIVILEGED_ROLES = ['postgres', 'supabase_admin', 'service_role'];

function fail(title: string, violations: string[]): never {
  throw new Error(
    `Refusing to start: ${title}\n\n${violations.map((v, i) => `  ${i + 1}. ${v}`).join('\n\n')}\n`,
  );
}

/** The login role in a connection string, with Supavisor's `.<project-ref>` suffix removed. */
function connectionRole(url: string): string {
  return decodeURIComponent(new URL(url).username).split('.')[0] ?? '';
}

function assertProductionSafety(parsed: RawEnv): void {
  if (parsed.APP_ENV !== 'production') return;
  const violations: string[] = [];

  if (parsed.AUTH_DEV_BYPASS) {
    violations.push('AUTH_DEV_BYPASS mints tokens with no credential check; it must be false.');
  }
  if (parsed.PLAN_DEV_GRANT_ALL) {
    violations.push(
      'PLAN_DEV_GRANT_ALL grants every paid feature to every tenant and lifts every quota; it must be false.',
    );
  }
  if (parsed.AUTH_DEV_FIXED_OTP !== undefined) {
    violations.push('AUTH_DEV_FIXED_OTP is an OTP accepted for every phone; it must be unset.');
  }
  if (parsed.DEMO_OTP_ENABLED) {
    violations.push('DEMO_OTP_ENABLED makes 000000 sign in to every number; it must be false.');
  }
  if (NON_DELIVERING_OTP_PROVIDERS.includes(parsed.OTP_DELIVERY_PROVIDER)) {
    violations.push(
      `OTP_DELIVERY_PROVIDER=${parsed.OTP_DELIVERY_PROVIDER} never delivers an OTP, so nobody could sign in.`,
    );
  }

  for (const key of ['JWT_SECRET', 'OTP_HASH_SECRET'] as const) {
    const value = parsed[key].toLowerCase();
    if (PLACEHOLDER_SECRET_FRAGMENTS.some((fragment) => value.includes(fragment))) {
      violations.push(`${key} is a placeholder. Generate one: openssl rand -base64 48`);
    }
  }
  // Not grouped with the above: the message has to say where to get it, and a
  // placeholder here means every upload and download silently 401s.
  if (
    PLACEHOLDER_SECRET_FRAGMENTS.some((fragment) =>
      parsed.SUPABASE_SERVICE_ROLE_KEY.toLowerCase().includes(fragment),
    )
  ) {
    violations.push(
      'SUPABASE_SERVICE_ROLE_KEY is a placeholder. Copy the service_role key from the Supabase project API settings.',
    );
  }
  if (parsed.JWT_SECRET === parsed.OTP_HASH_SECRET) {
    violations.push('JWT_SECRET and OTP_HASH_SECRET must differ.');
  }

  if (parsed.CORS_ALLOWED_ORIGINS.includes('*')) {
    violations.push('CORS_ALLOWED_ORIGINS must be an exact allowlist, not "*".');
  }
  if (!parsed.DATABASE_SSL) {
    violations.push('DATABASE_SSL must be true.');
  }
  if (!parsed.DATABASE_SSL_REJECT_UNAUTHORIZED) {
    violations.push(
      'DATABASE_SSL_REJECT_UNAUTHORIZED must be true; supply the pooler CA in DATABASE_SSL_CA.',
    );
  }

  const role = connectionRole(parsed.DATABASE_URL);
  if (SUPABASE_PRIVILEGED_ROLES.includes(role)) {
    violations.push(
      `DATABASE_URL connects as "${role}", which bypasses row-level security. ` +
        `Connect as ${parsed.DATABASE_APP_ROLE_NAME} (created by db:bootstrap).`,
    );
  } else if (role !== parsed.DATABASE_APP_ROLE_NAME) {
    violations.push(
      `DATABASE_URL connects as "${role}" but DATABASE_APP_ROLE_NAME is ` +
        `"${parsed.DATABASE_APP_ROLE_NAME}".`,
    );
  }

  if (parsed.LOG_PRETTY) {
    violations.push('LOG_PRETTY must be false so logs stay machine-parseable.');
  }

  if (violations.length > 0) {
    fail(`${violations.length} unsafe setting(s) for APP_ENV=production.`, violations);
  }
}

function assertCoherence(parsed: RawEnv): void {
  const violations: string[] = [];

  if (parsed.AUTH_DEV_FIXED_OTP !== undefined) {
    if (!parsed.AUTH_DEV_BYPASS) {
      violations.push('AUTH_DEV_FIXED_OTP requires AUTH_DEV_BYPASS=true.');
    }
    if (parsed.AUTH_DEV_FIXED_OTP.length !== parsed.OTP_LENGTH) {
      violations.push('AUTH_DEV_FIXED_OTP must be OTP_LENGTH digits long.');
    }
  }
  if ((parsed.REVIEW_LOGIN_PHONE === undefined) !== (parsed.REVIEW_LOGIN_CODE === undefined)) {
    violations.push('REVIEW_LOGIN_PHONE and REVIEW_LOGIN_CODE are set together, or neither is.');
  }
  if (parsed.REVIEW_LOGIN_CODE !== undefined && parsed.REVIEW_LOGIN_CODE.length !== parsed.OTP_LENGTH) {
    violations.push('REVIEW_LOGIN_CODE must be OTP_LENGTH digits long.');
  }
  if (parsed.DATABASE_SSL_CA !== undefined && !parsed.DATABASE_SSL) {
    violations.push('DATABASE_SSL_CA has no effect while DATABASE_SSL=false.');
  }
  for (const key of OTP_PROVIDER_REQUIRED_KEYS[parsed.OTP_DELIVERY_PROVIDER]) {
    if (!parsed[key]) {
      violations.push(
        `${key} is required for OTP_DELIVERY_PROVIDER=${parsed.OTP_DELIVERY_PROVIDER}.`,
      );
    }
  }
  if (parsed.PAGE_SIZE_DEFAULT > parsed.PAGE_SIZE_MAX) {
    violations.push('PAGE_SIZE_DEFAULT cannot exceed PAGE_SIZE_MAX.');
  }
  if (parsed.NUMBER_BLOCK_SIZE_DEFAULT > parsed.NUMBER_BLOCK_SIZE_MAX) {
    violations.push('NUMBER_BLOCK_SIZE_DEFAULT cannot exceed NUMBER_BLOCK_SIZE_MAX.');
  }
  // Node closes a keep-alive socket that is still waiting on headers otherwise,
  // producing intermittent 502s behind a load balancer.
  if (parsed.HTTP_HEADERS_TIMEOUT_MS <= parsed.HTTP_KEEP_ALIVE_TIMEOUT_MS) {
    violations.push('HTTP_HEADERS_TIMEOUT_MS must be greater than HTTP_KEEP_ALIVE_TIMEOUT_MS.');
  }
  for (const key of ['IMPORT_ANALYSE_CHUNK_ROWS', 'IMPORT_APPLY_CHUNK_ROWS'] as const) {
    if (parsed[key] > parsed.IMPORT_MAX_ROWS) {
      violations.push(`${key} cannot exceed IMPORT_MAX_ROWS.`);
    }
  }

  if (violations.length > 0) fail('incoherent configuration.', violations);
}

function readPackageVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
    ) as { version?: string };
    return pkg.version ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

function buildEnv() {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    fail(
      'invalid environment configuration. See .env.example.',
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    );
  }

  const parsed = result.data;
  assertProductionSafety(parsed);
  assertCoherence(parsed);

  return Object.freeze({
    ...parsed,
    GST_ALLOWED_RATES: new Set<number>(parsed.GST_ALLOWED_RATES),
    isProduction: parsed.APP_ENV === 'production',
    isDevelopment: parsed.APP_ENV === 'development',
    version: readPackageVersion(),
  });
}

export const env = buildEnv();
export type Env = typeof env;

export const __testing = { envSchema, assertProductionSafety, assertCoherence };
