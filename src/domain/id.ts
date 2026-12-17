/**
 * Prefixed ids, `{prefix}_{uuid}` (ADR-0006). The prefix names the table, so
 * an id read in a log line, URL or support ticket says what it identifies, and
 * each table's id is its own type: passing one table's id where another's
 * belongs fails to compile. The db layer assigns ids (Postgres `uuidv7()`);
 * domain only names their shape.
 */
export type Id<P extends string> = `${P}_${string}`;
