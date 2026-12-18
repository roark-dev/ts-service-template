import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LLM_MODEL,
  loadApiConfig,
  loadConfig,
  loadLlmConfig,
  loadMcpOwner,
  loadOptionalLlmConfig,
} from './config.js';

const VALID_ENV = { DATABASE_URL: 'postgres://user:pass@localhost:5432/app' };

describe('loadConfig', () => {
  it('applies defaults with only the required variables set', () => {
    const config = loadConfig(VALID_ENV);
    expect(config).toEqual({
      databaseUrl: 'postgres://user:pass@localhost:5432/app',
      port: 3000,
      logLevel: 'info',
      logPretty: false,
      workerIntervalMs: 60_000,
      taskStaleAfterMs: 86_400_000,
      shutdownGraceMs: 10_000,
    });
  });

  it('parses explicit values, coercing numerics from strings', () => {
    const config = loadConfig({
      ...VALID_ENV,
      PORT: '8080',
      LOG_LEVEL: 'debug',
      LOG_PRETTY: 'true',
      WORKER_INTERVAL_MS: '500',
      TASK_STALE_AFTER_MS: '60000',
      SHUTDOWN_GRACE_MS: '0',
    });
    expect(config.port).toBe(8080);
    expect(config.logLevel).toBe('debug');
    expect(config.logPretty).toBe(true);
    expect(config.workerIntervalMs).toBe(500);
    expect(config.taskStaleAfterMs).toBe(60_000);
    expect(config.shutdownGraceMs).toBe(0);
  });

  it('rejects a missing DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/Invalid configuration/);
  });

  it('rejects a non-postgres DATABASE_URL', () => {
    expect(() => loadConfig({ DATABASE_URL: 'mysql://localhost/app' })).toThrow(
      /Invalid configuration/,
    );
  });

  it('rejects an out-of-range port instead of silently substituting a default', () => {
    expect(() => loadConfig({ ...VALID_ENV, PORT: '0' })).toThrow(/Invalid configuration/);
    expect(() => loadConfig({ ...VALID_ENV, PORT: '70000' })).toThrow(/Invalid configuration/);
  });

  it('rejects a non-numeric numeric field', () => {
    expect(() => loadConfig({ ...VALID_ENV, WORKER_INTERVAL_MS: 'often' })).toThrow(
      /Invalid configuration/,
    );
  });

  it('rejects an unknown LOG_PRETTY value rather than treating it as false', () => {
    expect(() => loadConfig({ ...VALID_ENV, LOG_PRETTY: 'yes' })).toThrow(/Invalid configuration/);
  });
});

it('requires a strong auth secret only for the API and validates the public origin', () => {
  expect(() => loadApiConfig(VALID_ENV)).toThrow();
  expect(() => loadApiConfig({ ...VALID_ENV, BETTER_AUTH_SECRET: 'short' })).toThrow();
  const secret = 'x'.repeat(32);
  expect(
    loadApiConfig({ ...VALID_ENV, BETTER_AUTH_SECRET: secret, APP_ORIGIN: 'http://localhost:5173' })
      .auth,
  ).toEqual({ secret, origin: 'http://localhost:5173' });
  expect(() =>
    loadApiConfig({ ...VALID_ENV, BETTER_AUTH_SECRET: secret, APP_ORIGIN: 'ftp://wrong' }),
  ).toThrow();
});

it('requires an explicit owner for the local MCP tool', () => {
  expect(() => loadMcpOwner({})).toThrow();
  expect(loadMcpOwner({ MCP_USER_ID: 'alice' })).toBe('alice');
});

function thrownLlmConfigMessage(env: Record<string, string>): string {
  try {
    loadLlmConfig(env);
  } catch (error) {
    if (error instanceof Error) return error.message;
  }
  throw new Error('expected loadLlmConfig to throw an Error');
}

describe('loadLlmConfig', () => {
  const KEY = 'sk-or-v1-test-key';

  it('needs only the API key and defaults the model', () => {
    expect(loadLlmConfig({ OPENROUTER_API_KEY: KEY })).toEqual({
      apiKey: KEY,
      model: DEFAULT_LLM_MODEL,
    });
  });

  it('is required only by its own loader, so the API, worker and MCP start without a key', () => {
    const env = { ...VALID_ENV, BETTER_AUTH_SECRET: 'x'.repeat(32), MCP_USER_ID: 'alice' };
    expect(() => loadApiConfig(env)).not.toThrow();
    expect(() => loadMcpOwner(env)).not.toThrow();
    expect(() => loadLlmConfig(env)).toThrow(/OPENROUTER_API_KEY/);
  });

  it('trims the API key', () => {
    expect(loadLlmConfig({ OPENROUTER_API_KEY: `  ${KEY}\n` }).apiKey).toBe(KEY);
  });

  it('rejects an empty or whitespace-only API key without echoing it', () => {
    for (const bad of ['', '\t \t\n ']) {
      const message = thrownLlmConfigMessage({ OPENROUTER_API_KEY: bad });
      expect(message).toMatch(/OPENROUTER_API_KEY/);
      if (bad) expect(message).not.toContain(bad);
    }
  });

  it('never echoes the API key when another LLM setting is invalid', () => {
    const message = thrownLlmConfigMessage({ OPENROUTER_API_KEY: KEY, LLM_MODEL: 'Not A Model' });
    expect(message).toMatch(/LLM_MODEL/);
    expect(message).not.toContain(KEY);
  });

  it('accepts an OpenRouter vendor/model id', () => {
    for (const model of ['openai/gpt-5.2', 'meta-llama/llama-4-maverick:free']) {
      expect(loadLlmConfig({ OPENROUTER_API_KEY: KEY, LLM_MODEL: model }).model).toBe(model);
    }
  });

  it('rejects a model id that is not vendor/model', () => {
    for (const model of ['', 'claude-opus', 'Anthropic/Claude', 'a/b/c', ' anthropic/x', 'a/']) {
      expect(() => loadLlmConfig({ OPENROUTER_API_KEY: KEY, LLM_MODEL: model })).toThrow(
        /LLM_MODEL/,
      );
    }
  });

  it('ships a default model that passes its own validation', () => {
    expect(loadLlmConfig({ OPENROUTER_API_KEY: KEY, LLM_MODEL: DEFAULT_LLM_MODEL }).model).toBe(
      DEFAULT_LLM_MODEL,
    );
  });
});

describe('loadOptionalLlmConfig', () => {
  const KEY = 'sk-or-v1-test-key';

  it('returns null when the API key is unset or blank, so the API can start without it', () => {
    expect(loadOptionalLlmConfig({})).toBeNull();
    // `OPENROUTER_API_KEY=` in .env (as env.example ships it) arrives as ''.
    expect(loadOptionalLlmConfig({ OPENROUTER_API_KEY: '' })).toBeNull();
  });

  it('loads the full config when the key is set', () => {
    expect(loadOptionalLlmConfig({ OPENROUTER_API_KEY: KEY })).toEqual({
      apiKey: KEY,
      model: DEFAULT_LLM_MODEL,
    });
  });

  it('still fails loudly on a set but invalid configuration', () => {
    expect(() => loadOptionalLlmConfig({ OPENROUTER_API_KEY: '   ' })).toThrow(
      /OPENROUTER_API_KEY/,
    );
    expect(() => loadOptionalLlmConfig({ OPENROUTER_API_KEY: KEY, LLM_MODEL: 'nope' })).toThrow(
      /LLM_MODEL/,
    );
  });
});
