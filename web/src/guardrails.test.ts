// @vitest-environment node
import { readdirSync } from 'node:fs';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const eslint = new ESLint();
// Typed lint builds the TypeScript program lazily: the first case to import a
// component pays for loading its types (seconds on a busy CI runner). Load
// every shared component once here, under its own ceiling, so no single case
// inherits that and trips the default 5s test timeout.
beforeAll(async () => {
  const ui = readdirSync(new URL('components/ui', import.meta.url))
    .filter((name) => name.endsWith('.tsx') && !name.includes('.test.'))
    .map((name, i) => `import * as M${i} from './components/ui/${name.slice(0, -4)}';`);
  await eslint.lintText(ui.join('\n'), { filePath: 'src/warm-up.tsx' });
}, 60_000);
async function lint(filePath: string, source: string) {
  const [file] = await eslint.lintText(source, { filePath });
  return file?.messages.map((message) => message.ruleId);
}
const rules = (path: string, source: string) => lint('src/' + path, source);
describe('web conventions', () => {
  it.each([
    ['features/tasks/logic/a.ts', "import {useState} from 'react'"],
    ['features/tasks/logic/a.ts', "import {useMountEffect} from '../../../lib/useMountEffect'"],
    ['features/tasks/stores/a.ts', "import {useMountEffect} from '../../../lib/useMountEffect.ts'"],
    [
      'features/tasks/components/a.tsx',
      "import {useMountEffect} from '../../../lib/useMountEffect'",
    ],
    ['features/tasks/logic/a.ts', "import {x} from '../hooks/x'"],
    ['features/tasks/components/a.ts', "import {x} from '../stores/x'"],
    ['features/tasks/stores/a.ts', "import {x} from '../../../api/client'"],
    ['features/tasks/stores/a.ts', "import {create} from 'zustand/vanilla'"],
    ['features/tasks/stores/a.ts', 'createUiStore(write=>({reset:()=>write({})}))'],
    ['features/tasks/stores/a.ts', 'createUiStore(set=>({set}))'],
    ['features/tasks/stores/a.ts', 'createUiStore(set=>{set({});return {}})'],
    ['features/tasks/hooks/a.ts', 'store.useSelector(state=>state)'],
    ['features/tasks/stores/a.ts', 'set({filter:"all"})'],
    ['features/tasks/hooks/a.ts', 'filters.useSelector()'],
    ['features/tasks/hooks/a.ts', 'store.setState({})'],
    ['features/tasks/hooks/a.ts', "import {x} from '../../other/components/x'"],
    ['routes/a.ts', "import('../features/tasks/logic/x')"],
    ['routes/a.ts', "import {x} from '../../../src/infra/db/auth'"],
    ['routes/a.ts', "import posthog from 'posthog-js'"],
    ['routes/a.ts', "import {initializeFaro} from '@grafana/faro-web-sdk'"],
    ['routes/a.ts', "fetch('/tasks')"],
    ['routes/a.ts', 'process.env.APP_ORIGIN'],
    ['routes/a.ts', 'import.meta.env.VITE_SECRET'],
  ])('blocks %s: %s', async (path, source) => {
    expect(await rules(path, source)).toContain('web/architecture');
  });
  it.each([
    ['routes/a.tsx', "import { useEffect } from 'react'"],
    ['features/tasks/hooks/a.ts', "import { useEffect as sync } from 'react'"],
    ['routes/a.test.tsx', "import React from 'react'; React.useEffect(() => {})"],
    ['routes/a.tsx', "import * as R from 'react'; R['useEffect'](() => {})"],
    ['routes/a.tsx', "import React from 'react'; const { useEffect: sync } = React"],
    ['lib/a.ts', "export { useEffect as useMount } from 'react'"],
    ['lib/a.ts', 'useEffect(() => {})'],
    ['lib/a.jsx', "const { useEffect: sync } = await import('react')"],
    ['lib/useMountEffect.test.ts', 'useEffect(setup, [])'],
    ['features/tasks/hooks/useMountEffect.ts', 'useEffect(setup, [])'],
    ['lib/useMountEffect.ts', 'useEffect(setup)'],
    ['lib/useMountEffect.ts', 'useEffect(setup, [value])'],
    ['lib/useMountEffect.ts', 'useEffect(setup, deps)'],
    ['lib/useMountEffect.ts', "export { useEffect as useMountEffect } from 'react'"],
    ['lib/useMountEffect.ts', "import { useEffect as sync } from 'react'"],
    ['lib/useMountEffect.ts', 'React.useEffect(setup, [value])'],
  ])('bans useEffect in %s: %s', async (path, source) => {
    expect(await rules(path, source)).toContain('no-restricted-syntax');
  });
  it('allows the mount-only wrapper and its use in feature hooks', async () => {
    const wrapper =
      "import { useEffect } from 'react';" +
      'export function useMountEffect(setup) { useEffect(setup, []) }';
    expect(await rules('lib/useMountEffect.ts', wrapper)).toEqual([]);
    expect(
      await rules(
        'features/tasks/hooks/a.ts',
        "import {useMountEffect} from '../../../lib/useMountEffect'",
      ),
    ).toEqual([]);
  });
  it('allows other hooks and text that mentions useEffect', async () => {
    expect(
      await rules('routes/a.tsx', "import React from 'react'; React.useState('useEffect')"),
    ).toEqual([]);
  });
  it.each([
    '<div style={{color:"red"}}/>',
    '<div className="p-[1px]"/>',
    'cn("md:w-[42rem]")',
    'cva("bg-(--custom)")',
  ])('blocks %s', async (source) => {
    expect(await rules('routes/a.tsx', source)).toContain('web/tokens');
  });
  it('requires a reason for disables', async () => {
    expect(await rules('routes/a.ts', '// oxlint-disable no-console')).toContain('web/reasons');
  });
  it('permits real boundaries, actions and tokens', async () => {
    expect(
      await rules('features/tasks/stores/a.ts', 'createUiStore(set=>({reset:()=>set({})}))'),
    ).toEqual([]);
    expect(await rules('routes/a.tsx', '<p className="data-[state=active]:p-4"/>')).toEqual([]);
  });
});
