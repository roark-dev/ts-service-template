// @vitest-environment node
import { readFileSync } from 'node:fs';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint();
const easing = 'web/no-ease-in';
const timing = 'web/max-duration';
const scale = 'web/min-scale';
const keyframes = 'web/no-keyframes';
const property = 'web/transition-properties';
const styles = 'web/no-style-writes';
const elevation = 'web/elevation';
async function lint(filePath: string, source: string) {
  const [file] = await eslint.lintText(source, { filePath });
  return file?.messages.map((message) => message.ruleId);
}
const rules = (path: string, source: string) => lint('src/' + path, source);
const ui = (file: string) => `import { Thing as Widget } from '${file}';\n`;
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
  it.each([
    'cva("h-11 px-5")',
    'const sizes = { icon: "size-10" }',
    '<div className="md:h-10"/>',
    'cn("data-[state=open]:size-9")',
    'cn(`h-7.5 ${x}`)',
    'cn("!h-12")',
    'cn("h-7")',
  ])('keeps control heights on tokens in components/ui: %s', async (source) => {
    expect(await rules('components/ui/new-control.tsx', source)).toContain('web/control-heights');
  });
  it.each([
    'cva("h-control px-control-x size-control-sm")',
    'cn("size-4 h-5 size-6.5 min-w-5")',
    'cn("h-auto h-full h-px size-full")',
    'cn("min-h-24 max-h-96 min-h-12")',
  ])('allows tokens, icons and min/max heights in components/ui: %s', async (source) => {
    expect(await rules('components/ui/new-control.tsx', source)).toEqual([]);
  });
  it('checks fixed control heights only in components/ui and not in its tests', async () => {
    expect(await rules('routes/a.tsx', 'cn("h-12")')).toEqual([]);
    expect(await rules('components/ui/a.test.tsx', 'cn("h-12")')).toEqual([]);
  });
  it.each([
    ['src/routes/a.tsx', ui('../components/ui/button') + '<Widget className="mt-2 h-12 w-full"/>'],
    ['src/routes/a.tsx', ui('#/components/ui/future') + '<Widget className="size-5"/>'],
    ['src/routes/a.tsx', ui('../components/ui/input') + '<Widget className={"h-8 pl-9"}/>'],
    ['src/routes/a.tsx', ui('../components/ui/input') + '<Widget className={cn("md:h-2.5", x)}/>'],
    ['src/routes/a.tsx', ui('../components/ui/input') + '<Widget className={`h-8 ${x}`}/>'],
    ['src/routes/a.tsx', ui('../components/ui/input') + '<Widget className={x ? "h-8" : ""}/>'],
    [
      'src/routes/a.tsx',
      'import * as Ui from \'../components/ui/dialog\';\n<Ui.Dialog className="size-96"/>',
    ],
    [
      'src/components/ui/composite.tsx',
      'import { Button } from \'./button\';\n<Button className="h-9"/>',
    ],
    [
      'playground/components/a.tsx',
      ui('../../src/components/ui/avatar') + '<Widget className="size-5"/>',
    ],
  ])('blocks height overrides on shared components in %s: %s', async (path, source) => {
    expect(await lint(path, source)).toContain('web/ui-sizes');
  });
  it.each([
    ['src/routes/a.tsx', ui('../components/ui/input') + '<Widget className="h-auto px-0"/>'],
    ['src/routes/a.tsx', ui('../components/ui/textarea') + '<Widget className="min-h-48 w-full"/>'],
    ['src/routes/a.tsx', ui('../components/ui/button') + '<Widget size="sm" className="mt-2"/>'],
    ['src/routes/a.tsx', ui('../components/ui/button') + '<Widget>{"h-12"}</Widget>'],
    ['src/routes/a.tsx', ui('../components/ui-kit/button') + '<Widget className="h-12"/>'],
    ['src/routes/a.tsx', 'import { Icon } from \'lucide-react\';\n<Icon className="size-4"/>'],
    ['src/routes/a.tsx', '<div className="h-12 size-8"/>'],
    [
      'src/components/ui/a.tsx',
      'import { Check } from \'lucide-react\';\n<Check className="size-4"/>',
    ],
    [
      'src/components/ui/a.tsx',
      'import { Avatar as Primitive } from \'radix-ui\';\n<Primitive.Root className="size-4"/>',
    ],
    ['src/routes/a.test.tsx', ui('../components/ui/input') + '<Widget className="h-8"/>'],
  ])('allows %s: %s', async (path, source) => {
    expect(await lint(path, source)).not.toContain('web/ui-sizes');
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
  it.each([
    ['<p className="ease-in"/>', easing],
    ['cn("hover:ease-in")', easing],
    ['cva("!ease-in")', easing],
    ['const base = "p-4 ease-in!"', easing],
    ['<p className="duration-400"/>', timing],
    ['cn("md:delay-500")', timing],
    ['cn("motion-safe:duration-1000")', timing],
    ['cn("delay-301")', timing],
    ['<p className="scale-0"/>', scale],
    ['cn("data-[state=open]:scale-50")', scale],
    ['cn("-scale-50")', scale],
    ['cn("group-hover:scale-x-90")', scale],
    ['cn("!scale-y-0")', scale],
    ['cn("scale-z-75")', scale],
    ['<p className="animate-bounce"/>', keyframes],
    ['cn("motion-safe:animate-pulse")', keyframes],
    ['cn("animate-ping!")', keyframes],
    ['<p className="transition"/>', property],
    ['cn("transition-all")', property],
    ['cn("hover:transition")', property],
    ['cn("!transition-shadow")', property],
    ['cva("transition-discrete")', property],
    ['const base = "hover:transition"', property],
    ['<p className={`p-4 ${x} transition-all`}/>', property],
    ['el.style.setProperty("--x", "1px")', styles],
    ['ref.current?.style.setProperty("--drag", y)', styles],
    ['el.style.transform = "none"', styles],
    ['el.style["--x"] = "1px"', styles],
    ['el.style = "color: red"', styles],
  ])('flags motion in %s', async (source, rule) => {
    expect(await rules('routes/a.tsx', source)).toEqual([rule]);
  });
  it.each([
    'cn("ease-in-out ease-out ease-linear duration-300 delay-300 duration-150")',
    'cn("scale-95 scale-97 scale-100 scale-105 -scale-100 scale-x-95 scale-3d")',
    'cn("animate-spin animate-none transition-transform transition-opacity")',
    'cn("transition-colors transition-none")',
    '<p className="hover:ease-out md:duration-200 data-[state=open]:scale-95 motion-safe:animate-spin hover:transition-colors !transition-opacity transition-transform!"/>',
    '<button aria-label="Ease in" title="transition">Transition</button>',
    'const step = "transition"; const label = "ease in and out"',
    "track('task_transitioned'); mutationKey: ['tasks', 'transition']",
    '<p className={`${x}ease-in`}/>',
    'const color = el.style.color',
  ])('allows %s', async (source) => {
    expect(await rules('routes/a.tsx', source)).toEqual([]);
  });
  it.each([
    '<p className="shadow"/>',
    '<p className="shadow-md"/>',
    'cn("hover:shadow-lg")',
    'cva("data-[state=active]:shadow-sm")',
    'cn("shadow-xs!")',
    'cn("shadow-black/10")',
    'cn("drop-shadow-md")',
    'cn("inset-shadow-sm")',
    'const base = "p-4 shadow-2xl"',
  ])('flags raw shadows in %s', async (source) => {
    expect(await rules('routes/a.tsx', source)).toEqual([elevation]);
  });
  it.each([
    'cn("shadow-raised shadow-overlay shadow-modal shadow-none")',
    '<p className="hover:shadow-overlay data-[state=active]:shadow-raised"/>',
    '<p title="shadow">A shadow falls</p>',
    "const label = level.replace('shadow-', '')",
  ])('allows %s', async (source) => {
    expect(await rules('routes/a.tsx', source)).toEqual([]);
  });
  it('flags raw shadows in the playground too', async () => {
    const [file] = await eslint.lintText('cn("shadow-md")', { filePath: 'playground/a.tsx' });
    expect(file?.messages.map((message) => message.ruleId)).toEqual([elevation]);
  });
  it('keeps keyframe animations out of the theme', () => {
    const css = readFileSync(new URL('styles.css', import.meta.url), 'utf8');
    expect(css).not.toMatch(/@keyframes|--animate-(?!spin\b)/);
  });
});
