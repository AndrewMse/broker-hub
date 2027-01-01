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

/** The time, moved on each minute: for the list of expiries. */
export function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
