import type { BookAccount } from '../book/types.ts';
import type { Prices, Quote, StockFacts } from '../prices/types.ts';
import { knownFrom } from './moves.ts';
import type { Known } from './types.ts';

/** The prices for the day's moves, with the ones kept from last time where Yahoo can't be reached. */

export interface Saved {
  /** ISO time each was fetched */
  prices: Record<string, Known & { fetched: string }>;
  /** Keyed `from:to` */
  rates: Record<string, { rate: number; fetched: string }>;
}

export interface Loaded {
  known: Map<string, Known>;
  rates: Map<string, number>;
  /** When the oldest saved figure used was fetched. Null when none was needed. */
  savedFrom: string | null;
  /** Something couldn't be reached and had nothing saved either */
  unreached: boolean;
  /** To keep for next time: only what is held now */
  save: Saved;
}

export const noneSaved: Saved = { prices: {}, rates: {} };

export const savedKey = 'moved.prices.v2';

/** Keeps what was just saved, or nothing at all once no account is left */
export function keepPrices(store: { set(key: string, value: string): void; remove(key: string): void }, save: Saved, accounts: number) {
  if (accounts) store.set(savedKey, JSON.stringify(save));
  else store.remove(savedKey);
}

const both = <T extends { date: string }>(a: T[], b: T[]) => [...a, ...b.filter((x) => !a.some((y) => y.date === x.date))].sort((x, y) => (x.date < y.date ? -1 : 1));
const together = (facts: StockFacts, latest: Quote): StockFacts => ({
  ...facts, price: latest.price, at: latest.at, previousClose: latest.previousClose,
  splits: both(facts.splits, latest.splits ?? []), points: both(facts.points, latest.closes ?? []),
});

export async function loadMoveData(accounts: BookAccount[], base: string, prices: Prices, saved: Saved, now: Date): Promise<Loaded> {
  const holdings = accounts.flatMap((a) => a.holdings).filter((h) => !h.option && h.code);
  const codes = [...new Set(holdings.map((h) => h.code!))];
  const dates = new Map(codes.map((code) => [code, holdings.flatMap((h) => (h.code === code && h.stated ? [h.stated.on.slice(0, 10)] : []))]));
  const currencies = [...new Set(holdings.map((h) => h.currency))];
  const fetched = now.toISOString();
  const out: Loaded = { known: new Map(), rates: new Map([[base, 1]]), savedFrom: null, unreached: false, save: { prices: {}, rates: {} } };
  const old = (when: string) => {
    if (!out.savedFrom || when < out.savedFrom) out.savedFrom = when;
  };

  await Promise.all([
    ...codes.map(async (code) => {
      // The price is the one the total uses. The year of prices adds the older closes and splits.
      const [result, latest] = await Promise.all([prices.facts(code), prices.quote(code)]);
      let entry = result.ok ? { ...knownFrom(latest.ok ? together(result.value, latest.value) : result.value, dates.get(code)), fetched } : undefined;
      if (!result.ok && result.problem !== 'notFound') {
        entry = saved.prices[code];
        if (entry) old(entry.fetched);
        else out.unreached = true;
      }
      if (!entry) return;
      out.known.set(code, entry);
      out.save.prices[code] = entry;
    }),
    ...currencies
      .filter((c) => c !== base)
      .map(async (c) => {
        const pair = `${c}:${base}`;
        const result = await prices.rate(c, base);
        let entry = result.ok ? { rate: result.value.rate, fetched } : undefined;
        if (!result.ok && result.problem !== 'notFound') {
          entry = saved.rates[pair];
          if (entry) old(entry.fetched);
          else out.unreached = true;
        }
        if (!entry) return;
        out.rates.set(c, entry.rate);
        out.save.rates[pair] = entry;
      }),
  ]);
  return out;
}
