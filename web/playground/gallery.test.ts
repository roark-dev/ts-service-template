// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Guardrail: the design-system page must show every component in the library,
// so a new file in components/ui cannot slip past visual review.
const gallery = ['components/DesignSystem.tsx', 'components/DesignFoundations.tsx']
  .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
  .join('\n');
const components = readdirSync(new URL('../src/components/ui/', import.meta.url))
  .filter((file) => file.endsWith('.tsx'))
  .map((file) => file.replace(/\.tsx$/, ''));

describe('design system gallery', () => {
  it('finds the component library', () => {
    expect(components.length).toBeGreaterThan(10);
  });
  it.each(components)('shows %s', (name) => {
    expect(gallery).toContain(`/components/ui/${name}'`);
  });
});
