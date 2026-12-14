const url = PUBLIC_ENV.VITE_FARO_URL;
const faro =
  typeof window !== 'undefined' && url
    ? import('@grafana/faro-web-sdk')
        .then(({ initializeFaro }) =>
          initializeFaro({
            url,
            app: { name: 'ridgeline' },
          }),
        )
        .catch(() => undefined)
    : undefined;
export const logger = {
  error(error: unknown) {
    void faro?.then((sdk) =>
      sdk?.api.pushError(error instanceof Error ? error : new Error('Route failed')),
    );
  },
  info(message: string) {
    void faro?.then((sdk) => sdk?.api.pushLog([message]));
  },
};
