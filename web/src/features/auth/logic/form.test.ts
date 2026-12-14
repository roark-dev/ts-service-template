import { expect, it } from 'vitest';
import { Credentials } from './form';

it('validates email and password without trimming passwords', () => {
  const password = '  secret ';
  expect(Credentials.parse({ email: ' a@example.com ', password })).toEqual({
    email: 'a@example.com',
    password,
  });
  expect(Credentials.safeParse({ email: 'a', password: 'short' }).success).toBe(false);
});
