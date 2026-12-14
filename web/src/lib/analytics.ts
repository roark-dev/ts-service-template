import { logger } from './logger';

const key = PUBLIC_ENV.VITE_POSTHOG_KEY;
const analytics =
  typeof window !== 'undefined' && key
    ? import('posthog-js')
        .then(({ default: posthog }) =>
          posthog.init(key, {
            api_host: PUBLIC_ENV.VITE_POSTHOG_HOST,
            autocapture: false,
            person_profiles: 'identified_only',
            session_recording: {
              sampleRate: 0.1,
              maskAllInputs: true,
              maskTextSelector: '[data-private]',
            },
          }),
        )
        .catch((error: unknown) => logger.error(error))
    : undefined;

export function track(event: 'task_created' | 'task_transitioned') {
  void analytics?.then((client) => client?.capture(event));
}
