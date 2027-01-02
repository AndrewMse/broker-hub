import type { Currency, Exposure, ExposureBucket, StockExposure } from '../api/types.ts';
import { inZone } from '../prices/parse.ts';
import { optionDelta } from './greeks.ts';
import { groupKeys } from './groups.ts';
import type { Market } from './market.ts';
import { instrumentOf, portfolioOf, valueAccounts } from './portfolio.ts';
import { oldShares, splitsIn } from './splits.ts';
import type { BookAccount, BookHolding } from './types.ts';
import { convert, halfSplit, type Valued } from './value.ts';

/**
 * The real Exposure answer. Company sectors come from exact listings. Country and fund contents are unknown. Pure.
 */
const limits = { stock: 0.15, sector: 0.5 };
const unknown = 'Unknown';
const yearMs = 365 * 86_400_000;

/** 16:00 in New York on that date. */
function closing(date: string) {
  const summer = Date.parse(`${date}T20:00:00Z`);
  return inZone(summer / 1000, 'America/New_York').time === 16 * 3600 ? summer : Date.parse(`${date}T21:00:00Z`);
}

/** The shares an option position moves like, times the price: null without enough to go on. */
function optionEffect(account: BookAccount, h: BookHolding, market: Market, now: Date): number | null {
  const o = h.option!;
  const facts = h.code ? market.facts.get(h.code) : undefined;
  const years = (closing(o.expiry) - now.getTime()) / yearMs;
  if (!facts || facts.listing.currency !== h.currency || !facts.volatility1y || !(facts.price > 0) || !(o.strike > 0) || !(years > 0)) return null;
  const splits = splitsIn(market);
  if (halfSplit(market.quotes.get(h.code!) ?? facts, splits.get(h.code!))) return null;
  // The agreed price may still be from before a split
  const spot = facts.price * oldShares(account, h, splits);
  return optionDelta(o.kind, spot, o.strike, years, facts.volatility1y) * h.qty * o.multiplier * spot;
}

export function exposureOf(accounts: BookAccount[], base: Currency, market: Market, now: Date, sectors: ReadonlyMap<string, string> = new Map()): Exposure {
  const p = portfolioOf(accounts, base, market, now);
  const net = p.totalBase;
  const valued = valueAccounts(accounts, market);
  const all = valued.flatMap((a) => a.values);
  const key = groupKeys(all.map((v) => v.holding));

  const stocks = new Map<string, { parts: Valued[]; shares: number; cfd: number; options: number | null }>();
  const stock = (v: Valued) => {
    const id = key(v.holding);
    const found = stocks.get(id) ?? { parts: [] as Valued[], shares: 0, cfd: 0, options: 0 as number | null };
    found.parts.push(v);
    stocks.set(id, found);
    return found;
  };
  /** Stocks with a holding that couldn't be counted: their total is unknown too */
  const unsure = new Set<string>();
  const currency = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  let otherEquity = 0;
  let nonEquity = 0;
  let counted = 0;
  const leftOut = new Map(accounts.map((a) => [a.broker, 0]));

  for (const v of all) {
    const h = v.holding;
    if (h.option) {
      const effect = convert(optionEffect(accounts.find((a) => a.broker === h.broker)!, h, market, now), h.currency, market);
      const s = stock(v);
      if (effect === null) {
        s.options = null;
        add(leftOut, h.broker, 1);
        continue;
      }
      if (s.options !== null) s.options += effect;
      add(currency, h.currency, effect);
      counted += 1;
      continue;
    }
    // A CFD counts here at its full size
    const size = convert(v.size, h.currency, market);
    if (size === null) {
      unsure.add(key(h));
      add(leftOut, h.broker, 1);
      continue;
    }
    counted += 1;
    const type = v.quote?.listing.type;
    if (h.form === 'crypto' || h.form === 'bond' || h.form === 'other' || type === 'crypto') {
      nonEquity += size;
      continue;
    }
    add(currency, h.currency, size);
    if (h.form === 'etf' || type === 'etf' || type === 'index') {
      otherEquity += size;
      continue;
    }
    const s = stock(v);
    if (h.form === 'cfd') s.cfd += size;
    else s.shares += size;
  }

  // A share of the total is certain only when nothing is missing from the total
  const complete = p.leftOut === 0 && p.cashLeftOut === 0;

  const list: StockExposure[] = [...stocks]
    .map(([id, s]) => {
      const gross = s.shares + s.cfd;
      const total = s.options === null || unsure.has(id) ? null : gross + s.options;
      const knownSectors = new Set(s.parts.flatMap(({ holding }) => {
        const sector = holding.code && (holding.form === 'share' || holding.form === 'cfd') ? sectors.get(holding.code) : undefined;
        return sector ? [sector] : [];
      }));
      return {
        instrument: instrumentOf(id, s.parts),
        code: (s.parts.find((v) => !v.holding.option && v.holding.code) ?? s.parts.find((v) => v.holding.code))?.holding.code ?? null,
        sector: knownSectors.size === 1 ? [...knownSectors][0] : unknown,
        country: unknown,
        beta: null,
        shares: s.shares,
        cfd: s.cfd,
        options: s.options,
        funds: 0,
        total,
        share: complete && total !== null && net !== null && net > 0 ? total / net : null,
        gross,
        viaFunds: [],
      };
    })
    .sort((a, b) => (b.total ?? b.gross) - (a.total ?? a.gross));

  const equity = counted || !all.length ? list.reduce((s, x) => s + (x.total ?? x.gross), 0) + otherEquity : null;
  const buckets = (m: Map<string, number>): ExposureBucket[] =>
    [...m]
      .filter(([, value]) => Math.abs(value) >= 0.005)
      .map(([label, value]) => ({ label, value, share: equity ? value / equity : 0 }))
      .sort((a, b) => b.value - a.value);
  const unsorted = equity ? new Map([[unknown, equity]]) : new Map<string, number>();
  const sectorBuckets = new Map<string, number>([[unknown, otherEquity]]);
  for (const stock of list) add(sectorBuckets, stock.sector, stock.total ?? stock.gross);

  return {
    currency: base,
    netLiquidation: complete ? net : null,
    equity,
    betaWeighted: null,
    spxDown1: null,
    stocks: list,
    otherEquity,
    nonEquity,
    bySector: buckets(sectorBuckets),
    byCountry: buckets(unsorted),
    byCurrency: buckets(currency),
    alerts: complete
      ? list
          .filter((s) => s.options !== null && (s.share ?? 0) > limits.stock)
          .map((s) => ({ label: s.instrument.name, share: s.share!, limit: limits.stock, basis: 'portfolio' as const }))
      : [],
    limits,
    leftOut: [...leftOut.values()].reduce((s, n) => s + n, 0),
    brokers: accounts.map((a) => ({ brokerId: a.broker, asOf: a.asOf, source: a.source, leftOut: leftOut.get(a.broker)! })),
  };
}
