import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teach the merger the control-size spacing keys from styles.css.
const twMerge = extendTailwindMerge({
  extend: { theme: { spacing: ['control', 'control-sm', 'control-x', 'control-x-sm'] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
