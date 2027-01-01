import type { Prices } from '../prices/types.ts';

const monthMs = 30 * 86_400_000;
const retryMs = 5 * 60_000;

export function sectorLookup(search: Prices['search'], now: () => number) {
  const cache = new Map<string, { until: number; answer: Promise<string | null> }>();

  return (code: string): Promise<string | null> => {
    const key = code.trim().toUpperCase();
    const cached = cache.get(key);
    if (cached && cached.until > now()) return cached.answer;
    if (cache.size >= 512) {
      for (const [symbol, entry] of cache) if (entry.until <= now()) cache.delete(symbol);
      if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    }
    const entry = {
      until: Infinity,
      answer: search(key).then((result) => {
        entry.until = now() + (result.ok ? monthMs : retryMs);
        if (!result.ok) return null;
        const match = result.value.find((listing) => listing.code.toUpperCase() === key && listing.type === 'stock');
        return match?.sector ?? null;
      }, () => {
        entry.until = now() + retryMs;
        return null;
      }),
    };
    cache.set(key, entry);
    return entry.answer;
  };
}
