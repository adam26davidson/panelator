import { useCallback, useRef, useState } from "react";

/**
 * Wraps an async act so a second call while one is in flight sends nothing (it resolves `undefined`). The ref closes
 * the gap before React shows `pending`, so a double press in one tick is still one call.
 */
export function useSingleFlight<A extends unknown[], R>(act: (...args: A) => Promise<R>) {
  const busy = useRef(false);
  const latest = useRef(act);
  latest.current = act;
  const [pending, setPending] = useState(false);
  const run = useCallback(async (...args: A): Promise<R | undefined> => {
    if (busy.current) return undefined;
    busy.current = true;
    setPending(true);
    try {
      return await latest.current(...args);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);
  return { run, pending };
}
