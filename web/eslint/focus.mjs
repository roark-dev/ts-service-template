import { classRule } from './classes.mjs';

// Focus comes from the focus-ring utility in styles.css: one outline for every
// control, sized by --focus-ring-width and --focus-ring-offset, coloured by --ring.
export const focus = {
  'focus-ring': classRule(
    'Show focus with focus-ring; its width, offset and colour are tokens in styles.css.',
    (utility) => /^(?:ring|outline)(?:-|$)/.test(utility) && utility !== 'outline-none',
  ),
};
