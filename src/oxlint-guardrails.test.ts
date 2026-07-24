/**
 * Guardrail tests for the oxlint layer (.oxlintrc.json).
 *
 * Oxlint runs as an ADDITIVE layer in front of ESLint: its value here is the
 * clippy-style "plausible but wrong" rules (oxc/*) that have no ESLint
 * equivalent, plus bans ESLint doesn't carry (blanket disable comments,
 * eval/new Function, console). Same philosophy as eslint-guardrails.test.ts:
 * lint adversarial probe files through the REAL config and assert every ban
 * fires, so a config refactor cannot quietly lose a guardrail.
 *
 * Probes are written to disk and removed afterwards. If a crashed run leaves
 * them behind, lint (both linters) fails loudly on the probe paths — they
 * cannot linger silently.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROBES = path.join(ROOT, 'src', '__oxlint-probes__');

const probeFiles: Record<string, string> = {
  // A guard clause that constructs its rejection and never throws it.
  [path.join(PROBES, 'missing-throw.ts')]: [
    'export function checkLimit(count: number): void {',
    '  if (count > 100) {',
    "    new Error('limit exceeded');",
    '  }',
    '}',
  ].join('\n'),
  // Impossible range check: always false.
  [path.join(PROBES, 'const-comparisons.ts')]: [
    'export const inRange = (value: number): boolean => value < 2 && value > 5;',
  ].join('\n'),
  // Arithmetic near-miss: `t += t + fee` where `t += fee` was meant.
  [path.join(PROBES, 'misrefactored-assign-op.ts')]: [
    'export function addFee(balance: number, fee: number): number {',
    '  let total = balance;',
    '  total += total + fee;',
    '  return total;',
    '}',
  ].join('\n'),
  // Blanket disable comments must name the rules they suppress.
  [path.join(PROBES, 'blanket-disable.ts')]: ['/* eslint-disable */', 'export const one = 1;'].join(
    '\n',
  ),
  // No eval / Function constructor / console anywhere.
  [path.join(PROBES, 'eval-console.ts')]: [
    "export const evaluated: unknown = eval('1');",
    "export const built: unknown = new Function('return 1');",
    "console.log('debugging');",
  ].join('\n'),
  // Sanity: a clean file produces no diagnostics (the layer is targeted, not noise).
  [path.join(PROBES, 'clean.ts')]: [
    'export const clamp = (x: number, lo: number, hi: number): number =>',
    '  Math.min(hi, Math.max(lo, x));',
  ].join('\n'),
};

/** oxlint --format=json output is untrusted input: validate at the edge. */
const OxlintOutput = z.object({
  diagnostics: z.array(z.object({ code: z.string(), filename: z.string() })),
});

/** execFileSync throws on non-zero exit; the JSON report is on its stdout. */
function stdoutOf(e: unknown): string | null {
  if (typeof e === 'object' && e !== null && 'stdout' in e && typeof e.stdout === 'string') {
    return e.stdout;
  }
  return null;
}

/** `filename` → set of diagnostic codes like "oxc(missing-throw)". */
let codesByFile: Map<string, string[]>;

function codesFor(filePath: string): string[] {
  return codesByFile.get(filePath) ?? [];
}

beforeAll(() => {
  rmSync(PROBES, { recursive: true, force: true });
  mkdirSync(PROBES, { recursive: true });
  for (const [file, content] of Object.entries(probeFiles)) {
    writeFileSync(file, `${content}\n`);
  }

  // oxlint exits non-zero when it finds errors — expected here, so don't throw
  // on status; parse stdout regardless.
  let stdout: string;
  try {
    stdout = execFileSync(
      'npx',
      ['oxlint', '-c', '.oxlintrc.json', '--format=json', ...Object.keys(probeFiles)],
      { cwd: ROOT, encoding: 'utf8' },
    );
  } catch (e) {
    const captured = stdoutOf(e);
    if (captured === null || captured.length === 0) throw e;
    stdout = captured;
  }

  const parsed = OxlintOutput.parse(JSON.parse(stdout));
  codesByFile = new Map();
  for (const d of parsed.diagnostics) {
    // oxlint reports filenames relative to its cwd; normalize to absolute.
    const file = path.resolve(ROOT, d.filename);
    const existing = codesByFile.get(file) ?? [];
    existing.push(d.code);
    codesByFile.set(file, existing);
  }
}, 240_000);

afterAll(() => {
  rmSync(PROBES, { recursive: true, force: true });
});

describe('oxc plausible-but-wrong detectors', () => {
  it('flags a constructed-but-never-thrown Error (guard clause that never fires)', () => {
    expect(codesFor(path.join(PROBES, 'missing-throw.ts'))).toContain('oxc(missing-throw)');
  });
  it('flags impossible comparison chains (broken range checks)', () => {
    expect(codesFor(path.join(PROBES, 'const-comparisons.ts'))).toContain('oxc(const-comparisons)');
  });
  it('flags misrefactored compound assignment (arithmetic near-miss)', () => {
    expect(codesFor(path.join(PROBES, 'misrefactored-assign-op.ts'))).toContain(
      'oxc(misrefactored-assign-op)',
    );
  });
});

describe('suppression and escape-hatch bans', () => {
  it('bans blanket eslint-disable comments (rules must be named)', () => {
    expect(codesFor(path.join(PROBES, 'blanket-disable.ts'))).toContain(
      'unicorn(no-abusive-eslint-disable)',
    );
  });
  it('bans eval, the Function constructor, and console', () => {
    const codes = codesFor(path.join(PROBES, 'eval-console.ts'));
    expect(codes).toContain('eslint(no-eval)');
    expect(codes).toContain('eslint(no-new-func)');
    expect(codes).toContain('eslint(no-console)');
  });
});

describe('signal, not noise', () => {
  it('a clean file (including a correct clamp) produces no diagnostics', () => {
    expect(codesFor(path.join(PROBES, 'clean.ts'))).toEqual([]);
  });
});
