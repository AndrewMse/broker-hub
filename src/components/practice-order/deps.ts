import { useEffect, useState } from 'react';
import { newId, practice } from '@/practice';
import { prices } from '@/prices';

export const deps = {
  engine: practice,
  newId,
  now: () => Date.now(),
  async priceTime(symbol: string) {
    const found = await prices.facts(symbol);
    return found.ok ? { price: Math.round(found.value.price * 1e4) / 1e4, at: found.value.at } : null;
  },
};

/**
 * Read once when the sheet opens, and again only on retry. Not a query: the app reloads those, and
 * what is held after an order must not replace that order's result.
 */
export function useOnce<T>(load: () => Promise<T>) {
  const [result, setResult] = useState<{ data?: T; failed?: boolean }>({});
  const [attempt, setAttempt] = useState(0);
  const [first] = useState(() => load);
  useEffect(() => {
    let open = true;
    first().then(
      (data) => open && setResult({ data }),
      () => open && setResult({ failed: true }),
    );
    return () => {
      open = false;
    };
  }, [first, attempt]);
  return {
    ...result,
    retry: () => {
      setResult({});
      setAttempt((n) => n + 1);
    },
  };
}

/** The time, moved on each minute: for the list of expiries. */
export function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
