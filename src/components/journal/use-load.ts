import { useCallback, useEffect, useState } from 'react';

/**
 * Reads again whenever `subscribe` says something changed. A failed re-read keeps what was read
 * before. `load` and `subscribe` must be the same functions on every render.
 */
export function useLoad<T>(load: () => Promise<T>, subscribe: (listener: () => void) => () => void) {
  const [state, setState] = useState<{ data?: T; failed: boolean }>({ failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let open = true;
    let turn = 0;
    const read = () => {
      const mine = ++turn;
      load().then(
        (data) => open && mine === turn && setState({ data, failed: false }),
        () => open && mine === turn && setState((old) => ({ data: old.data, failed: true })),
      );
    };
    read();
    const stop = subscribe(read);
    return () => {
      open = false;
      stop();
    };
  }, [load, subscribe, attempt]);
  const retry = useCallback(() => {
    setState({ failed: false });
    setAttempt((n) => n + 1);
  }, []);
  return { ...state, retry };
}
