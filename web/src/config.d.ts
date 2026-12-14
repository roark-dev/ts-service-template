import type { readEnv } from './env';

declare global {
  const SSR_API_ORIGIN: string;
  const PUBLIC_ENV: Omit<ReturnType<typeof readEnv>, 'API_ORIGIN'>;
}
