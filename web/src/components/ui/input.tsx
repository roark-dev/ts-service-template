import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from './cn';

const variants = cva(
  'w-full min-w-0 rounded-lg border border-input bg-background text-base shadow-raised transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-destructive md:text-sm',
  {
    variants: {
      size: {
        default: 'h-control px-control-x',
        sm: 'h-control-sm px-control-x-sm',
      },
    },
    defaultVariants: { size: 'default' },
  },
);
// `size` is the visual variant here, not the native character-width attribute.
export function Input({
  className,
  size,
  ...props
}: Omit<ComponentProps<'input'>, 'size'> & VariantProps<typeof variants>) {
  return <input className={cn(variants({ size }), className)} {...props} />;
}
