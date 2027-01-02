import type { AssetClass, BrokerAccount, Currency, HeldInstrument, Holding, Portfolio, PositionGroup } from '../api/types.ts';
import { brokerInfo } from '../brokers/info.ts';
import { groupKeys } from './groups.ts';
import type { Market } from './market.ts';
import type { BookAccount, BookHolding } from './types.ts';
import { convert, sum, valueOf, type Valued } from './value.ts';

/** The real Portfolio and Brokers answers. Pure: time and market figures are passed in. */

const assetClass: Record<BookHolding['form'], AssetClass> = {
  share: 'stock', cfd: 'stock', option: 'stock', etf: 'etf', crypto: 'crypto', bond: 'bond', other: 'stock',
};

export const symbolOf = (code: string | null, name: string) => (code ? code.replace(/(\.[A-Z]{1,3}|-USD)$/, '') : name.slice(0, 4).toUpperCase());

export function instrumentOf(key: string, list: Valued[]): HeldInstrument {
  const main = list.find((v) => !v.holding.option) ?? list[0];
  const h = main.holding;
  const price = h.option ? null : main.price;
  const previous = main.quote?.previousClose ?? null;
  return {
    id: key,
    symbol: symbolOf(h.code, h.name),
    name: h.name,
    assetClass: assetClass[h.form],
    currency: h.currency,
    price,
    // Only when the price shown is Yahoo's can its day be compared
    change1D: price !== null && previous && main.quote && (main.live || price === main.quote.price) ? main.quote.price / previous - 1 : null,
  };
}

const unitLabel = (h: BookHolding) => (h.option ? 'contracts' : h.form === 'crypto' ? 'coins' : h.form === 'bond' || h.form === 'other' ? 'units' : 'shares');

function asHolding(v: Valued, market: Market): Holding {
  const h = v.holding;
  const valueBase = convert(v.value, h.currency, market);
  return {
    id: h.id,
    brokerId: h.broker,
    form: h.form,
    quantity: h.qty,
    unitLabel: unitLabel(h),
    valueBase,
    ...(valueBase === null && { missing: v.value !== null ? ('rate' as const) : v.price === null ? ('price' as const) : ('value' as const) }),
    costBase: convert(v.cost, h.currency, market),
    ...(h.option && { option: { right: h.option.kind, strike: h.option.strike, expiry: h.option.expiry, multiplier: h.option.multiplier, currency: h.currency } }),
  };
}

export const valueAccounts = (accounts: BookAccount[], market: Market) => accounts.map((a) => ({ account: a, values: a.holdings.map((h) => valueOf(a, h, market)) }));

/** One line per broker and currency. */
function cashLines(a: BookAccount, market: Market) {
  const total = new Map<string, number>();
  for (const c of a.cash) total.set(c.currency, (total.get(c.currency) ?? 0) + c.amount);
  return [...total].map(([currency, amount]) => ({ brokerId: a.broker, currency, amount, valueBase: convert(amount, currency, market) }));
}

export function portfolioOf(accounts: BookAccount[], base: Currency, market: Market, _now: Date): Portfolio {
  const valued = valueAccounts(accounts, market);
  const key = groupKeys(accounts.flatMap((a) => a.holdings));
  const grouped = new Map<string, Valued[]>();
  for (const v of valued.flatMap((a) => a.values)) grouped.set(key(v.holding), [...(grouped.get(key(v.holding)) ?? []), v]);

  const groups: PositionGroup[] = [...grouped].map(([id, list]) => {
    const holdings = list.map((v) => asHolding(v, market));
    const value = sum(holdings.map((h) => h.valueBase));
    const complete = holdings.every((h) => h.valueBase !== null && h.costBase !== null);
    const cost = complete ? holdings.reduce((s, h) => s + h.costBase!, 0) : 0;
    // Divided by |cost| so a sold position's return has the right sign
    return { instrument: instrumentOf(id, list), holdings, valueBase: value, returnPct: complete && cost ? (value! - cost) / Math.abs(cost) : null };
  });
  groups.sort((a, b) => (b.valueBase ?? -Infinity) - (a.valueBase ?? -Infinity) || a.instrument.name.localeCompare(b.instrument.name));

  const cash = accounts.flatMap((a) => cashLines(a, market));
  const each = valued.map(({ account, values }) => {
    const mine = values.map((v) => convert(v.value, v.holding.currency, market));
    const value = sum([...mine, ...cash.filter((c) => c.brokerId === account.broker).map((c) => c.valueBase)]);
    return { account, value, leftOut: mine.filter((v) => v === null).length };
  });
  // What the brokers' subtotals are made of, and nothing else. Added up from the parts: an empty
  // account's 0 mustn't turn a total with nothing known into 0.
  const total = sum([...valued.flatMap((a) => a.values.map((v) => convert(v.value, v.holding.currency, market))), ...cash.map((c) => c.valueBase)]);
  return {
    currency: base,
    totalBase: total,
    cashBase: sum(cash.map((c) => c.valueBase)),
    groups,
    cash,
    byBroker: each.map(({ account, value, leftOut }) => ({
      broker: brokerInfo[account.broker],
      valueBase: value,
      share: value !== null && total !== null && total > 0 ? value / total : null,
      asOf: account.asOf,
      source: account.source,
      leftOut,
    })),
    leftOut: each.reduce((s, e) => s + e.leftOut, 0),
    cashLeftOut: cash.filter((c) => c.valueBase === null).length,
  };
}

export function brokerAccountsOf(accounts: BookAccount[], base: Currency, market: Market, now: Date): BrokerAccount[] {
  const { byBroker } = portfolioOf(accounts, base, market, now);
  return accounts.map((a, i) => {
    const broker = brokerInfo[a.broker];
    const own = broker.accountCurrency;
    // Straight from each amount's own currency: what is already in the account's currency needs no rate
    const inOwn = (amount: number | null, currency: string) => {
      const rate = market.rates.get(own);
      if (currency === own || amount === 0) return amount;
      const value = convert(amount, currency, market);
      return value === null || !rate ? null : value / rate;
    };
    const holdings = a.holdings.map((h) => inOwn(valueOf(a, h, market).value, h.currency));
    const lines = cashLines(a, market);
    const cash = lines.map((c) => inOwn(c.amount, c.currency));
    const slice = byBroker[i];
    return {
      broker,
      currency: broker.accountCurrency,
      value: sum([...holdings, ...cash]),
      cash: sum(cash),
      valueBase: slice.valueBase,
      cashLeftOut: cash.filter((v) => v === null).length,
      baseLeftOut: { holdings: slice.leftOut, cash: lines.filter((c) => c.valueBase === null).length },
      holdingsCount: a.holdings.length,
      instrumentsOffered: null,
      onlyHere: null,
      asOf: slice.asOf,
      source: slice.source,
      leftOut: holdings.filter((v) => v === null).length,
    };
  });
}
