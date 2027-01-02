import type { Api } from '../../api/contract.ts';
import type {
  AssetClass,
  BrokerAccount,
  Currency,
  Exposure,
  ExposureBucket,
  HeldInstrument,
  Holding,
  Portfolio,
  PositionGroup,
  StockExposure,
} from '../../api/types.ts';
import { brokerInfo } from '../../brokers/info.ts';
import type { Book, BookAccount, BookHolding } from '../types.ts';

/**
 * STAND-IN, development only: a rough portfolio, broker list and exposure from whatever is in the
 * book, with invented exchange rates. The real totals and merging replace it.
 */

const usdPer: Record<string, number> = { USD: 1, EUR: 1.1, GBP: 1.3, RON: 0.22, JPY: 0.0067 };
const convert = (amount: number | null, from: string, to: string) =>
  amount === null || !usdPer[from] || !usdPer[to] ? null : (amount * usdPer[from]) / usdPer[to];

/** Null when nothing in the list is known; 0 for an empty list. */
const known = (values: (number | null)[]) => {
  const numbers = values.filter((v): v is number => v !== null);
  return values.length && !numbers.length ? null : numbers.reduce((s, v) => s + v, 0);
};

const paid = (h: BookHolding) => (h.lots.length ? h.lots.reduce((s, l) => s + l.qty * l.price, 0) : null);

/** In the holding's currency. A CFD is the money put in plus its profit so far. */
function worth(h: BookHolding): { value: number | null; cost: number | null } {
  const cost = paid(h);
  const price = h.stated?.price ?? null;
  if (h.form === 'cfd') {
    const value = price === null || cost === null || h.moneyIn === null ? null : h.moneyIn + h.qty * price - cost;
    return { value, cost: h.moneyIn };
  }
  const size = h.option?.multiplier ?? 1;
  return { value: price === null ? null : h.qty * price * size, cost: cost === null ? null : cost * size };
}

function asHolding(h: BookHolding, base: Currency): Holding {
  const { value, cost } = worth(h);
  return {
    id: h.id,
    brokerId: h.broker,
    form: h.form,
    quantity: h.qty,
    unitLabel: h.form === 'option' ? 'contracts' : h.form === 'crypto' ? 'coins' : 'shares',
    valueBase: convert(value, h.currency, base),
    costBase: convert(cost, h.currency, base),
    option: h.option ? { right: h.option.kind, strike: h.option.strike, expiry: h.option.expiry, multiplier: h.option.multiplier, currency: h.currency } : undefined,
  };
}

const assetClass: Record<BookHolding['form'], AssetClass> = {
  share: 'stock', cfd: 'stock', option: 'stock', etf: 'etf', crypto: 'crypto', bond: 'bond', other: 'stock',
};

function instrumentOf(key: string, list: BookHolding[]): HeldInstrument {
  const main = list.find((h) => h.form !== 'option') ?? list[0];
  return {
    id: key,
    symbol: main.code?.split(/[.-]/)[0] ?? main.name.slice(0, 2).toUpperCase(),
    name: main.name,
    assetClass: assetClass[main.form],
    currency: main.currency,
    price: main.form === 'option' ? null : (main.stated?.price ?? null),
    change1D: null,
  };
}

const about = (a: BookAccount, leftOut: number) => ({ asOf: a.asOf, source: a.source, leftOut });

function portfolio(accounts: BookAccount[], base: Currency): Portfolio {
  const all = accounts.flatMap((a) => a.holdings);
  const byStock = new Map<string, BookHolding[]>();
  for (const h of all) {
    const key = h.code ?? h.isin ?? h.id;
    byStock.set(key, [...(byStock.get(key) ?? []), h]);
  }
  const groups: PositionGroup[] = [...byStock].map(([key, list]) => {
    const holdings = list.map((h) => asHolding(h, base));
    const value = known(holdings.map((h) => h.valueBase));
    const complete = holdings.every((h) => h.valueBase !== null && h.costBase !== null);
    const cost = complete ? holdings.reduce((s, h) => s + h.costBase!, 0) : 0;
    return { instrument: instrumentOf(key, list), holdings, valueBase: value, returnPct: complete && cost ? (value! - cost) / Math.abs(cost) : null };
  });
  groups.sort((a, b) => (b.valueBase ?? -Infinity) - (a.valueBase ?? -Infinity));

  const cash = accounts.flatMap((a) => a.cash.map((c) => ({ brokerId: a.broker, ...c, valueBase: convert(c.amount, c.currency, base) })));
  const values = groups.flatMap((g) => g.holdings.map((h) => h.valueBase));
  const total = known([...values, ...cash.map((c) => c.valueBase)]);
  const byBroker = accounts.map((a) => {
    const mine = a.holdings.map((h) => asHolding(h, base).valueBase);
    const value = known([...mine, ...cash.filter((c) => c.brokerId === a.broker).map((c) => c.valueBase)]);
    return {
      broker: brokerInfo[a.broker],
      valueBase: value,
      share: value !== null && total ? value / total : null,
      ...about(a, mine.filter((v) => v === null).length),
    };
  });
  return {
    currency: base,
    totalBase: total,
    cashBase: known(cash.map((c) => c.valueBase)),
    groups,
    cash,
    byBroker,
    leftOut: values.filter((v) => v === null).length,
    cashLeftOut: cash.filter((c) => c.valueBase === null).length,
  };
}

function brokers(accounts: BookAccount[], base: Currency): BrokerAccount[] {
  return accounts.map((a) => {
    const broker = brokerInfo[a.broker];
    const mine = broker.accountCurrency;
    const holdings = a.holdings.map((h) => convert(worth(h).value, h.currency, mine));
    const cash = known(a.cash.map((c) => convert(c.amount, c.currency, mine)));
    const value = known([...holdings, cash]);
    return {
      broker,
      currency: mine,
      value,
      cash,
      valueBase: convert(value, mine, base),
      holdingsCount: a.holdings.length,
      instrumentsOffered: null,
      onlyHere: null,
      ...about(a, holdings.filter((v) => v === null).length),
    };
  });
}

const limits = { stock: 0.15, sector: 0.5 };
const profiles: Record<string, { sector: string; country: string }> = {
  AAPL: { sector: 'Technology', country: 'United States' },
  NVDA: { sector: 'Technology', country: 'United States' },
};

function exposure(accounts: BookAccount[], base: Currency): Exposure {
  const p = portfolio(accounts, base);
  const net = p.totalBase;
  const stocks = new Map<string, StockExposure>();
  const sector = new Map<string, number>();
  const country = new Map<string, number>();
  const currency = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
  let otherEquity = 0;
  let nonEquity = 0;
  const brokerData = accounts.map((a) => ({ brokerId: a.broker, ...about(a, 0) }));
  let leftOut = 0;

  for (const a of accounts) {
    for (const h of a.holdings) {
      // A CFD counts here at its full size; options need estimates the stand-in doesn't make
      const size = h.form === 'cfd' ? (h.stated ? h.qty * h.stated.price : null) : worth(h).value;
      const value = h.form === 'option' ? null : convert(size, h.currency, base);
      if (value === null) {
        leftOut += 1;
        brokerData.find((b) => b.brokerId === a.broker)!.leftOut += 1;
        continue;
      }
      if (h.form === 'crypto' || h.form === 'bond' || h.form === 'other') {
        nonEquity += value;
        continue;
      }
      add(currency, h.currency, value);
      if (h.form === 'etf') {
        otherEquity += value;
        add(sector, 'Unknown', value);
        add(country, 'Unknown', value);
        continue;
      }
      const key = h.code ?? h.isin ?? h.id;
      const s = stocks.get(key) ?? {
        instrument: instrumentOf(key, [h]),
        ...(profiles[key] ?? { sector: 'Unknown', country: 'Unknown' }),
        beta: null,
        shares: 0, cfd: 0, options: 0, funds: 0, total: 0, share: null, gross: 0,
        viaFunds: [],
      };
      if (h.form === 'cfd') s.cfd += value;
      else s.shares += value;
      s.total = s.total! + value;
      s.gross += value;
      s.share = net ? s.total! / net : null;
      stocks.set(key, s);
      add(sector, s.sector, value);
      add(country, s.country, value);
    }
  }
  for (const h of accounts.flatMap((a) => a.holdings)) {
    const s = h.option && stocks.get(h.code ?? h.isin ?? h.id);
    if (s) s.options = null;
  }

  const list = [...stocks.values()].sort((a, b) => b.total! - a.total!);
  const equity = list.reduce((s, x) => s + x.total!, 0) + otherEquity;
  const buckets = (m: Map<string, number>): ExposureBucket[] =>
    [...m].map(([label, value]) => ({ label, value, share: equity ? value / equity : 0 })).sort((a, b) => b.value - a.value);
  return {
    currency: base,
    netLiquidation: net,
    equity,
    betaWeighted: null,
    spxDown1: null,
    stocks: list,
    otherEquity,
    nonEquity,
    bySector: buckets(sector),
    byCountry: buckets(country),
    byCurrency: buckets(currency),
    alerts: list
      .filter((s) => (s.share ?? 0) > limits.stock)
      .map((s) => ({ label: s.instrument.name, share: s.share!, limit: limits.stock, basis: 'portfolio' as const })),
    limits,
    leftOut,
    brokers: brokerData,
  };
}

export function createStandInAnswers(book: Book): Partial<Api> {
  return {
    portfolio: async (base) => portfolio(await book.accounts(), base),
    brokers: async (base) => brokers(await book.accounts(), base),
    exposure: async (base) => exposure(await book.accounts(), base),
  };
}
