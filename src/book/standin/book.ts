import { mergePayment } from '../payments.ts';
import type { Book, BookAccount, BookData, BookDividend, BookHolding, BookTrade } from '../types.ts';

/** STAND-IN, development only: every number here is invented. Kept in memory. */

/** The day on the phone's own calendar, not London's */
const day = (from: Date, offset: number) => {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

type Partially = Partial<BookHolding> & Pick<BookHolding, 'id' | 'broker' | 'name' | 'form' | 'qty' | 'currency'>;
const holding = (h: Partially): BookHolding => ({ code: null, isin: null, lots: [], moneyIn: null, option: null, stated: null, ...h });

export function standInAccounts(now: Date): BookAccount[] {
  const today = day(now, 0);
  const yesterday = day(now, -1);
  const old = day(now, -45);
  const lot = (boughtOn: string, qty: number, price: number) => ({ boughtOn, qty, price });
  return [
    {
      broker: 'ibkr',
      source: 'connected',
      asOf: yesterday,
      covered: [{ from: day(now, -366), to: yesterday }],
      cash: [
        { currency: 'EUR', amount: 1500 },
        { currency: 'USD', amount: 320 },
      ],
      holdings: [
        holding({ id: 'standin-ibkr-aapl', broker: 'ibkr', code: 'AAPL', isin: 'US0378331005', name: 'Apple', form: 'share', qty: 10, currency: 'USD', lots: [lot('2025-03-04', 10, 180)], stated: { price: 250, on: yesterday } }),
        holding({ id: 'standin-ibkr-put', broker: 'ibkr', code: 'AAPL', name: 'Apple put', form: 'option', qty: -1, currency: 'USD', lots: [lot(day(now, -20), -1, 4.2)], option: { kind: 'put', strike: 230, expiry: day(now, 30), multiplier: 100 }, stated: { price: 2.1, on: yesterday } }),
        holding({ id: 'standin-ibkr-fund', broker: 'ibkr', code: 'STANDIN.DE', isin: 'XX0000000001', name: 'Invented World Fund', form: 'etf', qty: 15, currency: 'EUR', lots: [lot('2025-06-10', 15, 92)], stated: { price: 101.5, on: yesterday } }),
        holding({ id: 'standin-ibkr-noprice', broker: 'ibkr', isin: 'XX0000000002', name: 'Invented Company Without a Price', form: 'share', qty: 40, currency: 'EUR', lots: [lot('2024-11-05', 40, 3.1)] }),
      ],
    },
    {
      broker: 'etoro',
      source: 'connected',
      asOf: today,
      covered: [{ from: day(now, -364), to: today }],
      cash: [{ currency: 'USD', amount: 410 }],
      holdings: [
        holding({ id: 'standin-etoro-aapl', broker: 'etoro', code: 'AAPL', isin: 'US0378331005', name: 'Apple', form: 'share', qty: 2.5, currency: 'USD', lots: [lot('2025-09-15', 2.5, 228)], stated: { price: 250.4, on: today } }),
        holding({ id: 'standin-etoro-nvda', broker: 'etoro', code: 'NVDA', isin: 'US67066G1040', name: 'Nvidia', form: 'cfd', qty: 4, currency: 'USD', lots: [lot('2026-05-02', 4, 160)], moneyIn: 320, stated: { price: 182, on: today } }),
        holding({ id: 'standin-etoro-btc', broker: 'etoro', code: 'BTC-USD', name: 'Bitcoin', form: 'crypto', qty: 0.01, currency: 'USD', lots: [lot('2025-02-01', 0.01, 70000)], stated: { price: 90000, on: today } }),
      ],
    },
    {
      // Old on purpose, to show the warning after 30 days
      broker: 'xtb',
      source: 'typed',
      asOf: old,
      cash: [{ currency: 'RON', amount: 900 }],
      holdings: [
        holding({ id: 'standin-xtb-tlv', broker: 'xtb', code: 'TLV.RO', name: 'Banca Transilvania', form: 'share', qty: 100, currency: 'RON', lots: [lot('2025-08-01', 60, 25), lot(day(now, -340), 40, 28)], stated: { price: 33, on: old } }),
      ],
    },
  ];
}

export function createStandInBook(now: Date, start: BookAccount[] = standInAccounts(now)): Book {
  let data: BookData = { accounts: start, trades: [], dividends: [], totals: [] };
  const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const add = <T extends BookTrade | BookDividend>(old: T[], next: T[]) => [
    ...new Map([...old, ...next].map((x) => [`${x.broker}:${x.id}`, x])).values(),
  ];
  const removals = new Map<string, number>();
  let replaced = 0;
  const book: Book = {
    async update(broker, change) {
      const next = change(copy(data.accounts.find((a) => a.broker === broker) ?? null));
      if (next) await book.save(next.account, next.trades, next.dividends);
      return !!next;
    },
    discards: (broker) => replaced + (removals.get(broker) ?? 0),
    accounts: async () => copy(data.accounts),
    trades: async (year) => copy(data.trades.filter((t) => !year || t.at.startsWith(String(year)))),
    async save(account, trades = [], dividends = []) {
      data = {
        ...data,
        accounts: [...data.accounts.filter((a) => a.broker !== account.broker), copy(account)],
        trades: add(data.trades, copy(trades)),
        dividends: add(data.dividends, copy(dividends).map((d) => mergePayment(data.dividends.find((o) => o.broker === d.broker && o.id === d.id), d, 'connection'))),
      };
    },
    async remove(broker) {
      removals.set(broker, (removals.get(broker) ?? 0) + 1);
      data = {
        ...data,
        accounts: data.accounts.filter((a) => a.broker !== broker),
        trades: data.trades.filter((t) => t.broker !== broker),
        dividends: data.dividends.filter((d) => d.broker !== broker),
      };
    },
    everything: async () => copy(data),
    async replace(next) {
      replaced += 1;
      data = copy(next);
    },
  };
  return book;
}
