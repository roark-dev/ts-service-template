import { classRule } from './classes.mjs';

// Shadows come from purpose-named elevation tokens in styles.css, so one edit
// there restyles every surface at that level, in light and dark.
const levels = ['shadow-raised', 'shadow-overlay', 'shadow-modal', 'shadow-none'];

export const elevation = {
  elevation: classRule(
    'Use an elevation token: shadow-raised, shadow-overlay or shadow-modal.',
    (utility) => /^(?:drop-|inset-)?shadow(?:-.+)?$/.test(utility) && !levels.includes(utility),
  ),
};
