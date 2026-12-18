/**
 * The ONE place `process.env` may be read (lint-enforced: eslint.config.mjs
 * bans `process.env` everywhere else in src/**). Every knob is declared here
 * with a Zod field — typed, bounded, defaulted — so a typo'd or out-of-range
 * variable fails loudly at startup, not silently mid-flight.
 *
 * NOTE on defaults: `.default()` substitutes only on an UNDEFINED input,
 * never on a falsy parsed value — an explicit `PORT=0` is rejected by the
 * bound, not silently replaced. This is why ad-hoc `Number(x) || fallback`
 * parsing is lint-banned (the numeric-falsy footgun).
 */
import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const EnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  // Pretty-printing is an EXPLICIT opt-in for local dev shells, never ambient
  // TTY detection — pino-pretty is a devDependency absent from the prod image
  // (see src/shared/logger.ts).
  LOG_PRETTY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  /** How often the worker's maintenance loop ticks. */
  WORKER_INTERVAL_MS: z.coerce.number().int().min(100).default(60_000),
  /** A pending task older than this is auto-canceled by the worker. */
  TASK_STALE_AFTER_MS: z.coerce.number().int().min(1_000).default(86_400_000),
  /** How long shutdown waits for in-flight work before force-exiting. */
  SHUTDOWN_GRACE_MS: z.coerce.number().int().min(0).default(10_000),
});

export interface Config {
  readonly databaseUrl: string;
  readonly port: number;
  readonly logLevel: (typeof LOG_LEVELS)[number];
  readonly logPretty: boolean;
  readonly workerIntervalMs: number;
  readonly taskStaleAfterMs: number;
  readonly shutdownGraceMs: number;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(parsed.error)}`);
  }
  return {
    databaseUrl: parsed.data.DATABASE_URL,
    port: parsed.data.PORT,
    logLevel: parsed.data.LOG_LEVEL,
    logPretty: parsed.data.LOG_PRETTY,
    workerIntervalMs: parsed.data.WORKER_INTERVAL_MS,
    taskStaleAfterMs: parsed.data.TASK_STALE_AFTER_MS,
    shutdownGraceMs: parsed.data.SHUTDOWN_GRACE_MS,
  };
}

const AuthEnv = z.object({
  BETTER_AUTH_SECRET: z.string().min(32),
  APP_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .refine((value) => new URL(value).origin === value)
    .default('http://localhost:5173'),
});

export function loadApiConfig(env: Record<string, string | undefined> = process.env) {
  const { BETTER_AUTH_SECRET: secret, APP_ORIGIN: origin } = AuthEnv.parse(env);
  return { ...loadConfig(env), auth: { secret, origin } };
}

export function loadMcpOwner(env: Record<string, string | undefined> = process.env): string {
  return z.object({ MCP_USER_ID: z.string().trim().min(1) }).parse(env).MCP_USER_ID;
}

/** The OpenRouter model the agent uses unless `LLM_MODEL` overrides it. */
export const DEFAULT_LLM_MODEL = 'anthropic/claude-opus-5.5';

// An OpenRouter model id: `vendor/model`, optionally with a `:variant` suffix.
const OPENROUTER_MODEL_ID = /^[a-z0-9-]+\/[a-z0-9._:-]+$/;

const LlmEnv = z.object({
  OPENROUTER_API_KEY: z.string().trim().min(1),
  LLM_MODEL: z.string().regex(OPENROUTER_MODEL_ID).default(DEFAULT_LLM_MODEL),
});

/**
 * A separate loader so only the process that calls the LLM needs the key.
 * The error names the failing variables but never their values: Zod issues
 * omit the input unless asked, and `prettifyError` prints only messages and paths.
 */
export function loadLlmConfig(env: Record<string, string | undefined> = process.env) {
  const parsed = LlmEnv.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid LLM configuration:\n${z.prettifyError(parsed.error)}`);
  }
  return { apiKey: parsed.data.OPENROUTER_API_KEY, model: parsed.data.LLM_MODEL };
}

export type LlmConfig = ReturnType<typeof loadLlmConfig>;

/**
 * The API's loader: an unset or blank key (`OPENROUTER_API_KEY=` as
 * env.example ships it) means "no agent", so the API still starts and the
 * agent route answers 503. A key that IS set but invalid, or a bad
 * `LLM_MODEL`, still fails startup like every other setting here.
 */
export function loadOptionalLlmConfig(
  env: Record<string, string | undefined> = process.env,
): LlmConfig | null {
  const key = env['OPENROUTER_API_KEY'];
  return key === undefined || key === '' ? null : loadLlmConfig(env);
}
