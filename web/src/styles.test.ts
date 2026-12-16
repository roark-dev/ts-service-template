// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(import.meta.dirname, path), 'utf8');
const css = read('styles.css');
const button = read('components/ui/button.tsx');

// Brace depth at a position: 0 means the rule is unlayered and top-level.
const depthAt = (source: string, index: number) => {
  const before = source.slice(0, index);
  return before.split('{').length - before.split('}').length;
};

describe('motion defaults', () => {
  it('keeps class names in tests out of the shipped CSS', () => {
    expect(css).toContain("@source not './**/*.test.{ts,tsx}';");
  });

  it('keeps the bare transition utility out of the shipped CSS', () => {
    // `api.transition` in app code would otherwise emit a `.transition` rule that web/transition-properties bans.
    expect(css).toContain("@source not inline('transition');");
  });

  it('uses strong ease-out and ease-in-out curves', () => {
    expect(css).toContain('--ease-out: cubic-bezier(0.23, 1, 0.32, 1);');
    expect(css).toContain('--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);');
    expect(css).toContain('--default-transition-timing-function: var(--ease-out);');
  });

  it('applies hover only on devices with a fine pointer', () => {
    expect(css).toMatch(
      /@custom-variant hover \{\s*@media \(hover: hover\) and \(pointer: fine\) \{\s*&:hover \{\s*@slot;/,
    );
  });

  it('keeps fades and drops travel for reduced motion, outside every layer', () => {
    const rule =
      /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*::before,\s*::after \{\s*transition-property:([^;]+);/;
    const match = rule.exec(css);
    expect(match).not.toBeNull();
    const properties = match?.[1]?.split(',').map((property) => property.trim()) ?? [];
    expect(properties).toEqual(expect.arrayContaining(['opacity', 'color', 'background-color']));
    for (const travel of ['transform', 'translate', 'scale', 'rotate', 'all']) {
      expect(properties).not.toContain(travel);
    }
    expect(depthAt(css, match?.index ?? -1)).toBe(0);
  });

  it('spins faster than the 1s default with the built-in keyframes', () => {
    expect(css).toContain('--animate-spin: spin 700ms linear infinite;');
    expect(css).not.toContain('@keyframes');
  });

  it('presses buttons down with a transform transition', () => {
    expect(button).toContain('active:scale-97');
    expect(button).toContain('transition-transform');
  });
});

describe('elevation tokens', () => {
  const block = (selector: RegExp) => selector.exec(css)?.[1] ?? '';
  const light = block(/:root,\s*\.light \{([^}]*)\}/);
  const dark = block(/\.dark \{([^}]*)\}/);
  const theme = block(/@theme inline \{([^}]*)\}/);

  it.each(['raised', 'overlay', 'modal'])(
    'defines %s in both themes and as a shadow utility',
    (level) => {
      expect(light).toMatch(new RegExp(`--elevation-${level}: [^;]+;`));
      expect(dark).toMatch(new RegExp(`--elevation-${level}: [^;]+;`));
      expect(theme).toContain(`--shadow-${level}: var(--elevation-${level});`);
    },
  );
});

// The alpha of a translucent black such as `rgb(0 0 0 / 0.4)`, or 0.
const black = (value: string) => Number(/^rgb\(0 0 0 \/ (0?\.\d+)\)$/.exec(value)?.[1] ?? 0);

describe('scrim', () => {
  const block = (selector: RegExp) => selector.exec(css)?.[1] ?? '';
  const scrim = (selector: RegExp) => /--scrim: ([^;]+);/.exec(block(selector))?.[1] ?? '';

  it('dims the page behind dialogs with translucent black in both themes', () => {
    // A foreground-coloured scrim turns near-white in dark mode and lightens the page.
    expect(black(scrim(/:root,\s*\.light \{([^}]*)\}/))).toBeGreaterThan(0);
    expect(black(scrim(/\.dark \{([^}]*)\}/))).toBeGreaterThan(0);
    expect(block(/@theme inline \{([^}]*)\}/)).toContain('--color-scrim: var(--scrim);');
  });

  it('is what the dialog overlay uses', () => {
    const dialog = read('components/ui/dialog.tsx');
    expect(dialog).toContain('bg-scrim');
    expect(dialog).not.toContain('bg-foreground/');
  });
});

describe('focus ring', () => {
  const light = /:root,\s*\.light \{([^}]*)\}/.exec(css)?.[1] ?? '';
  const utility = /@utility focus-ring \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';

  it('sizes the ring from tokens', () => {
    expect(light).toMatch(/--focus-ring-width: [^;]+;/);
    expect(light).toMatch(/--focus-ring-offset: [^;]+;/);
  });

  it('draws one outline from the tokens, which forced-colors modes keep', () => {
    expect(utility).toContain('outline: none;');
    expect(utility).toMatch(
      /&:focus-visible \{\s*outline: var\(--focus-ring-width\) solid var\(--ring\);\s*outline-offset: var\(--focus-ring-offset\);/,
    );
  });

  it.each(['button', 'input', 'textarea', 'checkbox', 'tabs', 'dialog'])(
    'is how %s shows focus',
    (name) => {
      expect(read(`components/ui/${name}.tsx`)).toContain('focus-ring');
    },
  );
});
