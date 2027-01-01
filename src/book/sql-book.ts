import type { createDatabase, Tx } from '../lib/database.ts';
import type { Book, BookAccount, BookData, BookDividend, BookTrade, DayTotal } from './types.ts';

/** The saved book in `hub.db`. Pure apart from the database passed in, so `node --test` runs it. */

export interface SavedBook extends Book {
  /** Records today's total in each currency. True when this is the day's first. */
  saveTotals(totals: { currency: string; total: number }[]): Promise<boolean>;
  /** Trades and dividends alone. Saved holdings stay; `account` is saved only if that broker has none. */
  addHistory(account: BookAccount, trades: BookTrade[], dividends: BookDividend[]): Promise<void>;
  /** `alongside` runs in the same transaction: a restore writes the other parts of a copy with it */
  replace(data: BookData, alongside?: (tx: Tx) => Promise<void>): Promise<void>;
}

type Database = ReturnType<typeof createDatabase>;

const schema = {
  name: 'book',
  migrations: [
    `CREATE TABLE book_accounts (broker TEXT PRIMARY KEY, source TEXT NOT NULL, as_of TEXT NOT NULL);
     CREATE TABLE book_cash (broker TEXT NOT NULL, currency TEXT NOT NULL, amount REAL NOT NULL, PRIMARY KEY (broker, currency));
     CREATE TABLE book_holdings (broker TEXT NOT NULL, id TEXT NOT NULL, place INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (broker, id));
     CREATE TABLE book_trades (broker TEXT NOT NULL, id TEXT NOT NULL, at TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (broker, id));
     CREATE TABLE book_dividends (broker TEXT NOT NULL, id TEXT NOT NULL, paid_on TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (broker, id));
     CREATE TABLE book_totals (day TEXT NOT NULL, currency TEXT NOT NULL, total REAL NOT NULL, changed INTEGER NOT NULL, PRIMARY KEY (day, currency));
     CREATE TABLE book_changes (day TEXT PRIMARY KEY)`,
  ],
};

const brokers = ['ibkr', 'etoro', 'xtb'];
const byBroker = "CASE broker WHEN 'ibkr' THEN 0 WHEN 'etoro' THEN 1 ELSE 2 END";
const finite = (...values: unknown[]) => {
  if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) throw new Error('A figure in the account is not a number.');
};
const known = (broker: string) => {
  if (!brokers.includes(broker)) throw new Error('Unknown broker.');
};

/** A figure that isn't a number would be stored as nothing and read back as 0, so it is refused. */
function check(account: BookAccount, trades: BookTrade[], dividends: BookDividend[]) {
  known(account.broker);
  for (const c of account.cash) finite(c.amount);
  for (const h of account.holdings) {
    finite(h.qty, ...h.lots.flatMap((l) => [l.qty, l.price]));
    if (h.moneyIn !== null) finite(h.moneyIn);
    if (h.stated) finite(h.stated.price);
    if (h.option) finite(h.option.strike, h.option.multiplier);
  }
  for (const t of trades) finite(t.qty, t.price, ...(t.fee === null ? [] : [t.fee]), ...(t.realized === null ? [] : [t.realized]));
  for (const d of dividends) finite(d.gross, d.withheld);
  if ([...account.holdings, ...trades, ...dividends].some((x) => x.broker !== account.broker)) {
    throw new Error('These figures belong to another broker.');
  }
}

/** The day on the phone's own calendar. */
export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** What "holdings or cash changed" compares: not prices, not dates. */
const signature = (holdings: BookAccount['holdings'], cash: BookAccount['cash']) =>
  JSON.stringify([
    holdings.map((h) => [h.id, h.qty, h.moneyIn, h.lots.map((l) => [l.boughtOn, l.qty, l.price])]).sort(),
    cash.map((c) => [c.currency, Math.round(c.amount * 100)]).sort(),
  ]);

const parse = <T>(rows: { data: string }[]) => rows.map((r) => JSON.parse(r.data) as T);

export function createSavedBook(db: Database, now: () => Date): SavedBook {
  db.register(schema);

  const markChanged = (tx: Tx) => tx.runAsync('INSERT OR IGNORE INTO book_changes (day) VALUES (?)', [localDay(now())]);

  async function readAccounts(tx: Tx): Promise<BookAccount[]> {
    const accounts = await tx.getAllAsync<{ broker: BookAccount['broker']; source: BookAccount['source']; as_of: string }>(
      `SELECT broker, source, as_of FROM book_accounts ORDER BY ${byBroker}`,
      [],
    );
    const out: BookAccount[] = [];
    for (const a of accounts) {
      out.push({
        broker: a.broker,
        source: a.source,
        asOf: a.as_of,
        cash: (await tx.getAllAsync<BookAccount['cash'][number]>('SELECT currency, amount FROM book_cash WHERE broker = ? ORDER BY rowid', [a.broker])).map((c) => ({
          currency: c.currency,
          amount: c.amount,
        })),
        holdings: parse(await tx.getAllAsync<{ data: string }>('SELECT data FROM book_holdings WHERE broker = ? ORDER BY place', [a.broker])),
      });
    }
    return out;
  }

  const readTrades = async (tx: Tx) => parse<BookTrade>(await tx.getAllAsync('SELECT data FROM book_trades ORDER BY at, broker, id', []));

  async function writeAccount(tx: Tx, a: BookAccount) {
    await tx.runAsync('INSERT INTO book_accounts (broker, source, as_of) VALUES (?, ?, ?)', [a.broker, a.source, a.asOf]);
    for (const c of a.cash) await tx.runAsync('INSERT INTO book_cash (broker, currency, amount) VALUES (?, ?, ?)', [a.broker, c.currency, c.amount]);
    for (const [place, h] of a.holdings.entries()) {
      await tx.runAsync('INSERT INTO book_holdings (broker, id, place, data) VALUES (?, ?, ?, ?)', [a.broker, h.id, place, JSON.stringify(h)]);
    }
  }

  async function deleteAccount(tx: Tx, broker: string) {
    for (const table of ['book_accounts', 'book_cash', 'book_holdings']) await tx.runAsync(`DELETE FROM ${table} WHERE broker = ?`, [broker]);
  }

  async function addHistory(tx: Tx, trades: BookTrade[], dividends: BookDividend[]) {
    for (const t of trades) {
      await tx.runAsync('INSERT OR REPLACE INTO book_trades (broker, id, at, data) VALUES (?, ?, ?, ?)', [t.broker, t.id, t.at, JSON.stringify(t)]);
    }
    for (const d of dividends) {
      await tx.runAsync('INSERT OR REPLACE INTO book_dividends (broker, id, paid_on, data) VALUES (?, ?, ?, ?)', [d.broker, d.id, d.paidOn, JSON.stringify(d)]);
    }
  }

  return {
    // A write even to read: nothing can change between one table and the next
    accounts: () => db.write(readAccounts),

    async trades(year) {
      const all = await db.write(readTrades);
      return year ? all.filter((t) => t.at.startsWith(String(year))) : all;
    },

    async save(account, trades = [], dividends = []) {
      check(account, trades, dividends);
      await db.write(async (tx) => {
        const before = (await readAccounts(tx)).find((a) => a.broker === account.broker);
        if (!before || signature(before.holdings, before.cash) !== signature(account.holdings, account.cash)) await markChanged(tx);
        await deleteAccount(tx, account.broker);
        await writeAccount(tx, account);
        await addHistory(tx, trades, dividends);
      });
    },

    async remove(broker) {
      await db.write(async (tx) => {
        await deleteAccount(tx, broker);
        await tx.runAsync('DELETE FROM book_trades WHERE broker = ?', [broker]);
        await tx.runAsync('DELETE FROM book_dividends WHERE broker = ?', [broker]);
        await markChanged(tx);
      });
    },

    everything: () =>
      db.write(async (tx): Promise<BookData> => ({
        accounts: await readAccounts(tx),
        trades: await readTrades(tx),
        dividends: parse(await tx.getAllAsync('SELECT data FROM book_dividends ORDER BY paid_on, broker, id', [])),
        totals: (await tx.getAllAsync<Omit<DayTotal, 'changed'> & { changed: number }>('SELECT day, currency, total, changed FROM book_totals ORDER BY day, currency', [])).map(
          (t) => ({ ...t, changed: !!t.changed }),
        ),
      })),

    async addHistory(account, trades, dividends) {
      check(account, trades, dividends);
      await db.write(async (tx) => {
        if (!(await tx.getFirstAsync('SELECT 1 AS x FROM book_accounts WHERE broker = ?', [account.broker]))) await writeAccount(tx, account);
        await addHistory(tx, trades, dividends);
      });
    },

    async replace(data, alongside) {
      for (const a of data.accounts) check(a, [], []);
      for (const t of data.trades) {
        known(t.broker);
        finite(t.qty, t.price, ...(t.fee === null ? [] : [t.fee]), ...(t.realized === null ? [] : [t.realized]));
      }
      for (const d of data.dividends) {
        known(d.broker);
        finite(d.gross, d.withheld);
      }
      for (const t of data.totals) finite(t.total);
      await db.write(async (tx) => {
        for (const table of ['book_accounts', 'book_cash', 'book_holdings', 'book_trades', 'book_dividends', 'book_totals', 'book_changes']) {
          await tx.runAsync(`DELETE FROM ${table}`, []);
        }
        for (const a of data.accounts) await writeAccount(tx, a);
        await addHistory(tx, data.trades, data.dividends);
        for (const t of data.totals) {
          await tx.runAsync('INSERT INTO book_totals (day, currency, total, changed) VALUES (?, ?, ?, ?)', [t.day, t.currency, t.total, t.changed ? 1 : 0]);
        }
        await markChanged(tx);
        await alongside?.(tx);
      });
    },

    async saveTotals(totals) {
      for (const t of totals) finite(t.total);
      const day = localDay(now());
      return db.write(async (tx) => {
        const first = !(await tx.getFirstAsync('SELECT 1 AS x FROM book_totals WHERE day = ?', [day]));
        // Anything changed since the last day a total was saved
        const changed = await tx.getFirstAsync(
          `SELECT 1 AS x FROM book_changes WHERE day <= ? AND day > COALESCE((SELECT MAX(day) FROM book_totals WHERE day < ?), '')`,
          [day, day],
        );
        for (const t of totals) {
          await tx.runAsync('INSERT OR REPLACE INTO book_totals (day, currency, total, changed) VALUES (?, ?, ?, ?)', [day, t.currency, t.total, changed ? 1 : 0]);
        }
        return first && totals.length > 0;
      });
    },
  };
}
