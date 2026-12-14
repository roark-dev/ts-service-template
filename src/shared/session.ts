import { z } from 'zod';

/** Explicitly project the fields safe to send to the browser. */
export const SessionWire = z.object({ id: z.string(), name: z.string() }).nullable();
