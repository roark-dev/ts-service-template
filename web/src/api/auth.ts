import { createAuthClient } from 'better-auth/client';

const auth = createAuthClient();
export async function authenticate(
  register: boolean,
  credentials: { email: string; password: string },
) {
  const { error } = register
    ? await auth.signUp.email({ ...credentials, name: credentials.email.split('@')[0] ?? 'Member' })
    : await auth.signIn.email(credentials);
  if (error) throw new Error('Authentication failed');
}
export async function signOut() {
  const { error } = await auth.signOut();
  if (error) throw new Error('Sign out failed');
}
