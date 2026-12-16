import { cva, type VariantProps } from 'class-variance-authority';
import { Avatar as Primitive } from 'radix-ui';
import type { ComponentProps } from 'react';
import { cn } from './cn';

const variants = cva('relative flex shrink-0 overflow-hidden rounded-full', {
  variants: {
    // `sm` sits inline with text and icons, so it keeps the icon scale.
    size: { default: 'size-control-sm', sm: 'size-5' },
  },
  defaultVariants: { size: 'default' },
});
export function Avatar({
  className,
  size,
  ...props
}: ComponentProps<typeof Primitive.Root> & VariantProps<typeof variants>) {
  return <Primitive.Root className={cn(variants({ size }), className)} {...props} />;
}
export function AvatarFallback({ className, ...props }: ComponentProps<typeof Primitive.Fallback>) {
  return (
    <Primitive.Fallback
      className={cn(
        'flex size-full items-center justify-center rounded-full bg-secondary text-xs font-medium text-secondary-foreground',
        className,
      )}
      {...props}
    />
  );
}
