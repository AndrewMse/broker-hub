import type { BrokerId, Currency } from '../api/types.ts';
import { openOptions } from '../book/answers/options.ts';
import { groupKeys } from '../book/groups.ts';
import type { Market } from '../book/market.ts';
import { portfolioOf, valueAccounts } from '../book/portfolio.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { convert, type Valued } from '../book/value.ts';
import { estimateOption, hasExpired } from '../logic/options.ts';

/**
 * What your holdings would be worth if prices moved by the same percentage, at this same moment.
 * Shares, funds and crypto move by it, CFDs by what it does to their result, and options are estimated
 * again at the new share price. Cash stays. Pure: time and market figures are passed in.
 */

export type Still = 'noEstimate' | 'expired' | 'noBrokerPrice' | 'stalePrice';

export interface StillPosition {
  name: string;
  why: Still;
  /**
   * Set when, after the move, using the option would come to more than the total counts for it.
   * Both are whole amounts for the position, in `currency`.
   */
  short?: { using: number; counted: number; currency: string; sold: boolean };
}

export interface PastOption {
  key: string;
  broker: BrokerId;
  name: string;
  right: 'put' | 'call';
  strike: number;
  expiry: string;
  currency: string;
  contracts: number;
  /** Shares that would change hands */
  shares: number;
  /** What buying them (put) or being paid for them (call) comes to, in `currency` */
  money: number;
  /** Already past the agreed price today */
  already: boolean;
  /** Cash in this currency at that broker, for puts */
  cash: number | null;
  /** Shares you hold there for this call */
  held: number | null;
}

export interface Stress {
  currency: Currency;
  totalNow: number | null;
  totalAfter: number | null;
  change: number | null;
  /** Every stock that can be picked on its own */
  choices: { key: string; name: string }[];
  /** Largest changes first, in `currency` */
  biggest: { key: string; name: string; change: number }[];
  past: PastOption[];
  /** What buying the shares under every past put would take, in `currency`. Null without a rate. */
  moneyNeeded: number | null;
  /** Sold options whose share price isn't known */
  cannotTell: string[];
  /** Holdings and cash that aren't in the total */
  leftOut: string[];
  /** In the total, but not moved */
  still: StillPosition[];
}

const intrinsic = (right: 'put' | 'call', strike: number, spot: number) => Math.max(0, right === 'put' ? strike - spot : spot - strike);

/** The underlying's price, only when it is in the option's currency */
function spotOf(h: BookHolding, market: Market): number | null {
  if (!h.code) return null;
  const facts = market.facts.get(h.code);
  if (facts && facts.listing.currency === h.currency && facts.price > 0) return facts.price;
  const quote = market.quotes.get(h.code);
  return quote && quote.listing.currency === h.currency && quote.price > 0 ? quote.price : null;
}

/** The change of one option position, in its own currency, or why it stays where it is */
function optionChange(h: BookHolding, move: number, market: Market, now: Date): number | Omit<StillPosition, 'name'> {
  const o = h.option!;
  if (hasExpired(o.expiry, now)) return { why: 'expired' };
  // The same price the total counts this option at
  const mark = h.stated?.price ?? null;
  if (mark === null) return { why: 'noBrokerPrice' };
  const spot = spotOf(h, market);
  const volatility = (h.code ? market.facts.get(h.code)?.volatility1y : null) ?? null;
  const at = (price: number | null) => estimateOption({ right: o.kind, strike: o.strike, expiry: o.expiry, spot: price, volatility, now });
  const using = spot === null ? null : intrinsic(o.kind, o.strike, spot * (1 + move));
  const unmoved = (why: Still) => {
    if (using === null || !(using > mark + 1e-9)) return { why };
    const whole = Math.abs(h.qty) * o.multiplier;
    return { why, short: { using: using * whole, counted: mark * whole, currency: h.currency, sold: h.qty < 0 } };
  };
  // Worth more used today than the broker says it is worth: that price is out of date
  if (spot !== null && intrinsic(o.kind, o.strike, spot) > mark + 1e-9) return unmoved('stalePrice');
  const before = at(spot);
  const after = spot === null ? null : at(spot * (1 + move));
  if (!before || !after) return unmoved('noEstimate');
  // The broker's price moved by what the estimate moves, and never below what using it then would bring
  const will = Math.max(using!, mark + after.price - before.price);
  return (will - mark) * h.qty * o.multiplier;
}

export function stressOf(accounts: BookAccount[], base: Currency, market: Market, now: Date, move: number, only: string | null): Stress {
  const all = valueAccounts(accounts, market).flatMap((a) => a.values);
  const key = groupKeys(all.map((v) => v.holding));
  const groups = new Map<string, Valued[]>();
  for (const v of all) groups.set(key(v.holding), [...(groups.get(key(v.holding)) ?? []), v]);
  const nameOf = (list: Valued[]) => {
    const main = list.find((v) => !v.holding.option);
    return main ? main.holding.name : (list[0].holding.code ?? list[0].holding.name);
  };

  const portfolio = portfolioOf(accounts, base, market, now);
  const leftOut: string[] = [];
  const still: Stress['still'] = [];
  const changes = new Map<string, number>();

  for (const v of all) {
    const h = v.holding;
    const value = convert(v.value, h.currency, market);
    if (value === null) {
      leftOut.push(h.name);
      continue;
    }
    const group = key(h);
    if (only !== null && group !== only) continue;
    let change: number;
    if (h.option) {
      const found = optionChange(h, move, market, now);
      if (typeof found !== 'number') {
        still.push({ name: h.name, ...found });
        continue;
      }
      change = found;
    } else {
      // A CFD moves by its result on the whole amount, not on the money put in
      change = (h.form === 'cfd' || h.moneyIn !== null ? v.size! : v.value!) * move;
    }
    changes.set(group, (changes.get(group) ?? 0) + convert(change, h.currency, market)!);
  }
  for (const p of portfolio.cash) if (p.valueBase === null) leftOut.push(`Cash in ${p.currency}`);

  const past: PastOption[] = [];
  const cannotTell: string[] = [];
  // Expired options can't be used any more, and hold on to no shares or cash
  const alive = accounts.map((a) => ({ ...a, holdings: a.holdings.filter((h) => !h.option || !hasExpired(h.option.expiry, now)) }));
  const cover = new Map(openOptions(alive, base, now).openPositions.map((p) => [`${p.broker}|${p.id}`, p.cover]));
  for (const account of alive) {
    for (const h of account.holdings) {
      const o = h.option;
      if (!o || !(h.qty < 0)) continue;
      if (only !== null && key(h) !== only) continue;
      const spot = spotOf(h, market);
      if (spot === null) {
        cannotTell.push(h.name);
        continue;
      }
      const beyond = (price: number) => intrinsic(o.kind, o.strike, price) > 0;
      if (!beyond(spot * (1 + move))) continue;
      const shares = -h.qty * o.multiplier;
      past.push({
        key: `${h.broker}:${h.id}`,
        broker: h.broker,
        name: h.name,
        right: o.kind,
        strike: o.strike,
        expiry: o.expiry,
        currency: h.currency,
        contracts: -h.qty,
        shares,
        money: shares * o.strike,
        already: beyond(spot),
        cash: o.kind === 'put' ? (account.cash.find((c) => c.currency === h.currency)?.amount ?? 0) : null,
        held: o.kind === 'call' ? (cover.get(`${h.broker}|${h.id}`)?.covered ?? null) : null,
      });
    }
  }
  past.sort((a, b) => a.expiry.localeCompare(b.expiry) || a.key.localeCompare(b.key));

  const needed = past.filter((p) => p.right === 'put').map((p) => convert(p.money, p.currency, market));
  const change = portfolio.totalBase === null ? null : [...changes.values()].reduce((s, c) => s + c, 0);
  return {
    currency: base,
    totalNow: portfolio.totalBase,
    totalAfter: change === null ? null : portfolio.totalBase! + change,
    change,
    choices: [...groups]
      .filter(([, list]) => list.some((v) => v.holding.option || v.value !== null))
      .map(([id, list]) => ({ key: id, name: nameOf(list) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    biggest: [...changes]
      .filter(([, c]) => Math.abs(c) >= 0.005)
      .map(([id, c]) => ({ key: id, name: nameOf(groups.get(id)!), change: c }))
      .sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.name.localeCompare(b.name)),
    past,
    moneyNeeded: needed.some((n) => n === null) ? null : needed.reduce<number>((s, n) => s + n!, 0),
    cannotTell,
    leftOut,
    still,
  };
}

/** What was typed, as a fraction. A fall can't reach everything lost, which has no option estimate. */
export function moveFrom(percent: number | null, fall: boolean): number | null {
  if (percent === null || !(percent > 0) || percent > (fall ? 99 : 500)) return null;
  return (fall ? -percent : percent) / 100;
}
