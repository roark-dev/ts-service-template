import type { ReactNode } from 'react';
import { cn } from '../../src/components/ui/cn';

// Every class is spelled out so Tailwind's scanner generates it.
const colors = [
  'bg-background',
  'bg-foreground',
  'bg-card',
  'bg-popover',
  'bg-primary',
  'bg-primary-foreground',
  'bg-secondary',
  'bg-accent',
  'bg-muted',
  'bg-muted-foreground',
  'bg-border',
  'bg-input',
  'bg-ring',
  'bg-destructive',
  'bg-success',
  'bg-warning',
  'bg-info',
  'bg-scrim',
] as const;
const radii = ['rounded-sm', 'rounded-md', 'rounded-lg', 'rounded-xl', 'rounded-full'] as const;
const controls = [
  ['control', 'h-control', 'Buttons and inputs'],
  ['control-sm', 'h-control-sm', 'Small buttons, inputs, tabs and avatars'],
] as const;
const elevations = [
  ['shadow-raised', 'Inputs and active tabs'],
  ['shadow-overlay', 'Tooltips and menus'],
  ['shadow-modal', 'Dialogs'],
] as const;
const type = [
  ['text-3xl font-semibold', 'Heading 1'],
  ['text-2xl font-semibold', 'Heading 2'],
  ['text-lg font-semibold', 'Heading 3'],
  ['text-base', 'Body'],
  ['text-sm', 'Small'],
  ['text-xs text-muted-foreground', 'Caption'],
] as const;

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}
export function Row({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3">{children}</div>;
}

export function Foundations() {
  return (
    <>
      <Section title="Color tokens">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
          {colors.map((swatch) => (
            <div key={swatch} className="space-y-1">
              <div className={cn('h-10 rounded-md border border-border', swatch)} />
              <p className="truncate text-xs text-muted-foreground">{swatch.replace('bg-', '')}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Radius">
        <Row>
          {radii.map((radius) => (
            <div key={radius} className="space-y-1 text-center">
              <div className={cn('size-12 border-2 border-primary bg-muted', radius)} />
              <p className="text-xs text-muted-foreground">{radius.replace('rounded-', '')}</p>
            </div>
          ))}
        </Row>
      </Section>

      <Section title="Control sizes">
        {controls.map(([name, height, use]) => (
          <div key={name} className="flex items-center gap-3">
            <div
              className={cn(
                'flex w-32 shrink-0 items-center rounded-md border border-primary bg-muted px-control-x text-xs',
                height,
              )}
            >
              {name}
            </div>
            <p className="text-xs text-muted-foreground">{use}</p>
          </div>
        ))}
      </Section>

      <Section title="Elevation">
        <Row>
          {elevations.map(([shadow, use]) => (
            <div key={shadow} className="space-y-2">
              <div
                className={cn(
                  'flex h-16 w-40 items-center justify-center rounded-lg border border-border bg-card text-xs',
                  shadow,
                )}
              >
                {shadow.replace('shadow-', '')}
              </div>
              <p className="text-xs text-muted-foreground">{use}</p>
            </div>
          ))}
        </Row>
      </Section>

      <Section title="Typography">
        {type.map(([style, name]) => (
          <p key={name} className={style}>
            {name} — The quick brown fox
          </p>
        ))}
      </Section>
    </>
  );
}
