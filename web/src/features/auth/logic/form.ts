import { z } from 'zod';

export const Credentials = z.strictObject({
  email: z.string().trim().pipe(z.email('Enter a valid email address.')),
  password: z.string().min(8, 'Use at least 8 characters.').max(128, 'Use 128 characters or less.'),
});
