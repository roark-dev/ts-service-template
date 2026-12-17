import { z } from 'zod';

/**
 * The edge schema for a prefixed id (ADR-0006): the prefix, an underscore,
 * then a UUID. It infers `` `${P}_${string}` `` — the domain's `Id<P>` — so a
 * parsed id carries its table's type.
 */
export function prefixedId<P extends string>(prefix: P) {
  return z.templateLiteral([`${prefix}_` as const, z.uuid()]);
}
