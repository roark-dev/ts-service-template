/**
 * Typed domain errors. Layers above (app/, infra/http/) map these to their own
 * failure modes (HTTP status codes, retry decisions) by `instanceof` — never
 * by string-matching messages.
 */

export class InvalidTitleError extends Error {
  constructor(reason: string) {
    super(`Invalid task title: ${reason}`);
    this.name = 'InvalidTitleError';
  }
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: string,
    readonly to: string,
  ) {
    super(`Invalid task transition: ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}
