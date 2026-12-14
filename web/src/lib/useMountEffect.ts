import { useEffect, useRef, type EffectCallback } from 'react';

/** Use for external setup tied to a mount. Return cleanup that can also run in Strict Mode. */
export function useMountEffect(setup: EffectCallback): void {
  const initialSetup = useRef(setup);
  useEffect(() => initialSetup.current(), []);
}
