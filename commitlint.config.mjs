/**
 * Conventional-commit enforcement (commit-msg hook + CI). Greppable history
 * and machine-generatable changelogs; `feat:`/`fix:`/`chore:`/... prefixes.
 */
export default {
  extends: ['@commitlint/config-conventional'],
};
