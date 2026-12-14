import { expect, it, vi } from 'vitest';
import { logger } from './lib/logger';
import { Route } from './routes/__root';

it('sends caught route errors to the logger', () => {
  const log = vi.spyOn(logger, 'error');
  const error = new Error('Route failed');
  try {
    Route.options.onCatch?.(error);
    expect(log).toHaveBeenCalledExactlyOnceWith(error);
  } finally {
    log.mockRestore();
  }
});
