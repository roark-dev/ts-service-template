import { z } from 'zod';

const webEnv = z.object({
  API_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .refine((url) => new URL(url).origin === url)
    .default('http://127.0.0.1:3000'),
  VITE_FARO_URL: z.url({ protocol: /^https?$/ }).optional(),
  VITE_POSTHOG_KEY: z.string().min(1).optional(),
  VITE_POSTHOG_HOST: z.url({ protocol: /^https?$/ }).default('https://us.i.posthog.com'),
});
export function readEnv(source: Record<string, string | undefined>) {
  return webEnv.parse(source);
}
