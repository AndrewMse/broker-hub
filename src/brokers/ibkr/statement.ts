import { isoMoment } from '../../book/moment.ts';
import type { BookAccount, BookDividend, BookHolding, BookTrade, Lot, PaymentRow } from '../../book/types.ts';
import { majorCurrency, unitsPerMajor } from '../../prices/parse.ts';
import type { XmlElement } from '../xml.ts';
import { yahooFromIbkr } from '../yahooCodes.ts';

/**
 * A Flex Activity statement into the book's types. Null means incomplete: something needed is missing
 * or unreadable, and nothing may be saved from it. The account number and name are never read.
 */
export interface Statement {
  account: BookAccount;
  trades: BookTrade[];
  dividends: BookDividend[];
}

class Incomplete extends Error {}
const incomplete = (): never => {
  throw new Incomplete();
};

type Row = XmlElement['attrs'];

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** The query has its own date setting. Formats where day and month could swap are refused. */
export function readDate(text: string | undefined): { date: string; at: string } | null {
  const m = /^(?:(\d{4})(\d{2})(\d{2})|(\d{4})-(\d{2})-(\d{2})|(\d{2})-([A-Za-z]{3})-(\d{2}))(?:(?:;|, ?| |T)(\d{2}):?(\d{2}):?(\d{2}).*)?$/.exec(text ?? '');
  if (!m) return null;
  const year = m[1] ?? m[4] ?? `20${m[9]}`;
  const month = m[2] ?? m[5] ?? String(months.indexOf(m[8].toLowerCase()) + 1).padStart(2, '0');
  const day = m[3] ?? m[6] ?? m[7];
  const date = `${year}-${month}-${day}`;
  const at = isoMoment(m[10] ? `${date}T${m[10]}:${m[11]}:${m[12]}` : date);
  return at ? { date, at } : null;
}

const text = (row: Row, ...names: string[]) => {
  for (const name of names) if (row[name]?.trim()) return row[name].trim();
  return null;
};
const need = (row: Row, ...names: string[]) => text(row, ...names) ?? incomplete();
const maybeNumber = (row: Row, ...names: string[]) => {
  const value = text(row, ...names);
  if (value === null) return null;
  if (!/^-?(\d+(\.\d*)?|\.\d+)([eE]-?\d+)?$/.test(value)) incomplete();
  return Number(value);
};
const number = (row: Row, ...names: string[]) => maybeNumber(row, ...names) ?? incomplete();
const date = (row: Row, ...names: string[]) => readDate(need(row, ...names)) ?? incomplete();

/** The row's currency, in whole units, and how many of the row's own units make one. */
function money(row: Row) {
  const raw = need(row, 'currency');
  const currency = majorCurrency(raw);
  if (!/^[A-Z]{3}$/.test(currency)) incomplete();
  return { currency, units: unitsPerMajor(raw) };
}

const countryOf = (isin: string | null) => (isin && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) && !isin.startsWith('XS') ? isin.slice(0, 2) : null);
/** The same instrument gets the same id in every statement. */
const keyOf = (row: Row) =>
  text(row, 'conid') ?? [need(row, 'assetCategory'), need(row, 'symbol'), need(row, 'currency'), row.expiry, row.strike, row.putCall].filter(Boolean).join('-');
const holdingId = (row: Row) => `ibkr:${keyOf(row)}`;

interface Facts {
  isin: string | null;
  name: string | null;
  subCategory: string | null;
}

/** Names and ISINs, when the query has the instrument information section. */
function securities(statement: XmlElement) {
  const found = new Map<string, Facts>();
  for (const { attrs } of section(statement, 'SecuritiesInfo')?.children ?? []) {
    const facts = { isin: text(attrs, 'isin'), name: text(attrs, 'description'), subCategory: text(attrs, 'subCategory', 'type') };
    for (const key of [attrs.conid, attrs.symbol]) if (key) found.set(key, facts);
  }
  return (row: Row) => found.get(row.conid) ?? found.get(row.symbol) ?? null;
}

const section = (statement: XmlElement, name: string) => statement.children.find((c) => c.name === name);
const required = (statement: XmlElement, name: string) => section(statement, name) ?? incomplete();

function formOf(row: Row, facts: Facts | null): BookHolding['form'] {
  const category = need(row, 'assetCategory');
  if (category === 'OPT' || category === 'FOP') return 'option';
  if (category === 'STK') return /ETF/i.test(text(row, 'subCategory') ?? facts?.subCategory ?? '') ? 'etf' : 'share';
  if (category === 'FUND') return 'etf';
  if (category === 'CFD') return 'cfd';
  if (category === 'CRYPTO') return 'crypto';
  return category === 'BOND' ? 'bond' : 'other';
}

function holdingOf(rows: Row[], on: string, factsOf: (row: Row) => Facts | null): BookHolding | null {
  const first = rows[0];
  const category = need(first, 'assetCategory');
  // Currency positions are the cash report's business
  if (category === 'CASH') return null;
  const facts = factsOf(first);
  const isOption = category === 'OPT' || category === 'FOP';
  const { currency, units } = money(first);
  const multiplier = isOption ? number(first, 'multiplier') : (maybeNumber(first, 'multiplier') ?? 1);
  const qtyOf = (row: Row) => number(row, 'position', 'quantity');
  const qty = rows.reduce((s, row) => s + qtyOf(row), 0);

  const form = formOf(first, facts);

  const lots: Lot[] = [];
  for (const row of rows) {
    const size = qtyOf(row);
    const cost = maybeNumber(row, 'costBasisMoney');
    const per = maybeNumber(row, 'costBasisPrice', 'openPrice');
    // Cost basis includes commissions. Options are priced per share, as quoted.
    const price = cost !== null && size ? cost / (size * (isOption ? multiplier : 1)) : per === null ? null : per * (isOption ? 1 : multiplier);
    const opened = text(row, 'openDateTime');
    if (price === null) continue;
    const on = opened ? (readDate(opened) ?? incomplete()) : null;
    lots.push({ boughtOn: on?.date ?? null, ...(on && on.at !== on.date && { boughtAt: on.at }), qty: size, price: price / units });
  }

  let price: number | null = maybeNumber(first, 'markPrice');
  if (category === 'BOND') {
    const value = maybeNumber(first, 'positionValue');
    // One row's value is for that row's quantity only
    price = value === null || !qtyOf(first) ? null : value / qtyOf(first);
  } else if (category === 'FUT') price = null;
  else if (price !== null && !isOption) price *= multiplier;

  let option: BookHolding['option'] = null;
  if (isOption) {
    const right = need(first, 'putCall');
    if (right !== 'P' && right !== 'C') incomplete();
    const strike = number(first, 'strike') / units;
    if (strike <= 0 || multiplier <= 0) incomplete();
    option = { kind: right === 'P' ? 'put' : 'call', strike, expiry: date(first, 'expiry').date, multiplier };
  }

  const symbol = need(first, 'symbol');
  const isin = isOption ? null : (text(first, 'isin') ?? facts?.isin ?? null);
  const code = isOption
    ? yahooFromIbkr(text(first, 'underlyingSymbol'), text(first, 'underlyingListingExchange', 'listingExchange'), currency)
    : category === 'STK' || category === 'FUND'
      ? yahooFromIbkr(symbol, text(first, 'listingExchange'), currency)
      : null;

  return {
    id: holdingId(first),
    broker: 'ibkr',
    code: multiplier === 1 || isOption ? code : null,
    isin,
    name: text(first, 'description') ?? facts?.name ?? symbol,
    form,
    qty,
    currency,
    // A cost known for only some lots would give a wrong total cost
    lots: lots.length === rows.length ? lots : [],
    // The statement doesn't say what was put into a CFD
    moneyIn: null,
    option,
    stated: price === null ? null : { price: price / units, on },
  };
}

function holdingsOf(statement: XmlElement, on: string, factsOf: (row: Row) => Facts | null): BookHolding[] {
  const byId = new Map<string, { lots: Row[]; summary: Row[] }>();
  for (const { name, attrs } of required(statement, 'OpenPositions').children) {
    if (name !== 'OpenPosition') incomplete();
    const level = need(attrs, 'levelOfDetail');
    if (level !== 'LOT' && level !== 'SUMMARY') incomplete();
    const id = holdingId(attrs);
    const found = byId.get(id) ?? { lots: [], summary: [] };
    (level === 'LOT' ? found.lots : found.summary).push(attrs);
    byId.set(id, found);
  }
  return [...byId.values()].flatMap(({ lots, summary }) => {
    // One level only, or quantities double. When both are there they must agree.
    if (lots.length && summary.length) {
      const total = (rows: Row[]) => rows.reduce((s, row) => s + number(row, 'position', 'quantity'), 0);
      if (Math.abs(total(lots) - total(summary)) > 1e-6) incomplete();
    }
    const holding = holdingOf(lots.length ? lots : summary, on, factsOf);
    return holding && holding.qty ? [holding] : [];
  });
}

function cashOf(statement: XmlElement): BookAccount['cash'] {
  const rows = required(statement, 'CashReport').children;
  const own = rows.filter((r) => need(r.attrs, 'currency') !== 'BASE_SUMMARY');
  // Only the base-currency total: the amounts per currency aren't there
  if (rows.length && !own.length) incomplete();
  const total = new Map<string, number>();
  for (const { attrs } of own) {
    const { currency, units } = money(attrs);
    total.set(currency, (total.get(currency) ?? 0) + number(attrs, 'endingCash') / units);
  }
  return [...total].flatMap(([currency, amount]) => (amount ? [{ currency, amount }] : []));
}

/**
 * What an option trade was on, and how the broker booked it ("notes": A, Ex, Ep). Extra: when a field
 * is missing or unreadable it is left out, and the statement is still complete.
 */
function optionExtras(attrs: Row, currency: string, units: number): Pick<BookTrade, 'option' | 'how'> {
  const codes = (attrs.notes ?? '').split(';');
  const how = codes.includes('A') ? 'assigned' : codes.includes('Ex') ? 'exercised' : codes.includes('Ep') ? 'expired' : null;
  const strike = Number(attrs.strike) / units;
  const multiplier = Number(attrs.multiplier);
  const expiry = readDate(attrs.expiry)?.date;
  const right = attrs.putCall === 'P' ? 'put' : attrs.putCall === 'C' ? 'call' : null;
  const isOption = attrs.assetCategory === 'OPT' || attrs.assetCategory === 'FOP';
  return {
    ...(how && { how }),
    ...(isOption && right && expiry && strike > 0 && Number.isFinite(multiplier) && multiplier > 0 && {
      option: {
        underlying: attrs.underlyingConid ? `ibkr:${attrs.underlyingConid}` : null,
        code: yahooFromIbkr(text(attrs, 'underlyingSymbol'), text(attrs, 'underlyingListingExchange', 'listingExchange'), currency),
        symbol: text(attrs, 'underlyingSymbol'),
        kind: right,
        strike,
        expiry,
        multiplier,
      },
    }),
  };
}

function tradesOf(statement: XmlElement, factsOf: (row: Row) => Facts | null): BookTrade[] {
  const rows = required(statement, 'Trades').children;
  const executions = rows.filter((r) => r.name === 'Trade' && r.attrs.levelOfDetail === 'EXECUTION');
  if (rows.length && !executions.length) incomplete();
  return executions.flatMap(({ attrs }) => {
    if (need(attrs, 'assetCategory') === 'CASH') return [];
    const { currency, units } = money(attrs);
    // A cancellation, `SELL (Ca.)` or `BUY (Ca.)`, takes an earlier trade back: its signs are kept as sent
    const cancels = /\(Ca\.?\)/i.test(attrs.buySell ?? '');
    let qty = number(attrs, 'quantity');
    if (!cancels && attrs.buySell?.startsWith('SELL') && qty > 0) qty = -qty;
    const realized = maybeNumber(attrs, 'fifoPnlRealized');
    const isin = text(attrs, 'underlyingSecurityID', 'isin') ?? factsOf(attrs)?.isin ?? null;
    // Commission is negative when paid, positive when given back
    const taxes = Math.abs(maybeNumber(attrs, 'taxes') ?? 0);
    const fee = ((cancels ? -taxes : taxes) - number(attrs, 'ibCommission')) / units;
    return [{
      // Its own id, so that it can never take the place of the trade it cancels
      id: need(attrs, 'tradeID', 'transactionID', 'ibExecID') + (cancels ? ':cancel' : ''),
      broker: 'ibkr' as const,
      holding: holdingId(attrs),
      form: formOf(attrs, factsOf(attrs)),
      at: date(attrs, 'dateTime', 'tradeDate').at,
      qty,
      price: number(attrs, 'tradePrice') / units,
      fee: Math.round(fee * 1e8) / 1e8,
      currency,
      realized: realized === null ? null : realized / units,
      country: countryOf(isin),
      name: factsOf(attrs)?.name ?? text(attrs, 'description', 'symbol') ?? undefined,
      ...(realized === 0 && /\bC\b/.test(attrs.openCloseIndicator ?? '') && { closes: true as const }),
      ...optionExtras(attrs, currency, units),
    }];
  });
}

const cents = (x: number) => Math.round(x * 1e8) / 1e8;

/**
 * Dividends and the tax taken from them, one line per stock, day and currency, across all the
 * accounts in the report: lines of their own would need the account number to tell them apart.
 */
function dividendsOf(statements: { statement: XmlElement; factsOf: (row: Row) => Facts | null; dates: { from: string; to: string } }[]): BookDividend[] {
  const found = new Map<string, BookDividend & { rows: PaymentRow[] }>();
  const taxedBy = new Map<BookDividend, string>();
  const rows = statements.flatMap(({ statement, ...of }) => required(statement, 'CashTransactions').children.map(({ attrs }) => ({ attrs, ...of })));
  for (const { attrs, factsOf, dates } of rows) {
    const type = need(attrs, 'type');
    const isTax = type === 'Withholding Tax';
    if (!isTax && type !== 'Dividends' && type !== 'Payment In Lieu Of Dividends') continue;
    // Tax can also be taken from interest, which names no stock
    if (!attrs.symbol && !attrs.conid) continue;
    const description = attrs.description ?? '';
    if (/return of capital|stock dividend|liquidation/i.test(description)) continue;
    const { currency, units } = money(attrs);
    const amount = number(attrs, 'amount') / units;
    const paidOn = date(attrs, 'dateTime', 'settleDate').date;
    const key = attrs.conid || attrs.symbol;
    const id = `div:${key}:${paidOn}:${currency}`;
    const line = found.get(id) ?? {
      id,
      broker: 'ibkr' as const,
      holding: `ibkr:${key}`,
      paidOn,
      gross: 0,
      withheld: 0,
      currency,
      country: countryOf(text(attrs, 'isin') ?? factsOf(attrs)?.isin ?? null),
      // The line's own description is about the payment
      name: factsOf(attrs)?.name ?? text(attrs, 'symbol') ?? undefined,
      rows: [],
    };
    // A correction keeps the day of the payment, and is booked later
    const on = readDate(attrs.reportDate)?.date;
    line.rows.push({ gross: isTax ? 0 : cents(amount), withheld: isTax ? cents(0 - amount) : 0, ...dates, ...(on && { on }) });
    if (isTax) {
      line.withheld -= amount;
      // A foreign company's US listing is taxed at home
      const by = /- ([A-Z]{2}) Tax/.exec(description)?.[1];
      if (by) taxedBy.set(line, by);
    } else line.gross += amount;
    found.set(id, line);
  }
  return [...found.values()].map((d) => ({ ...d, gross: cents(d.gross), withheld: cents(d.withheld), country: taxedBy.get(d) ?? d.country }));
}

export function readStatement(root: XmlElement): Statement | null {
  try {
    if (root.name !== 'FlexQueryResponse') incomplete();
    const list = required(root, 'FlexStatements');
    const statements = list.children.filter((c) => c.name === 'FlexStatement');
    // One statement per account; the count says none is missing
    if (!statements.length || Number(list.attrs.count) !== statements.length) incomplete();

    const account: BookAccount = { broker: 'ibkr', source: 'connected', asOf: '', cash: [], holdings: [] };
    const trades: BookTrade[] = [];
    const paying: Parameters<typeof dividendsOf>[0] = [];
    // Days every account's report holds. A report that doesn't say where it starts covers none.
    let from: string | null = '';
    let to = '9999-12-31';
    for (const statement of statements) {
      const on = date(statement.attrs, 'toDate').date;
      const facts = securities(statement);
      if (on > account.asOf) account.asOf = on;
      const start = readDate(statement.attrs.fromDate)?.date ?? null;
      from = from === null || start === null ? null : start > from ? start : from;
      if (on < to) to = on;
      account.holdings.push(...holdingsOf(statement, on, facts));
      for (const line of cashOf(statement)) {
        const same = account.cash.find((c) => c.currency === line.currency);
        if (same) same.amount += line.amount;
        else account.cash.push(line);
      }
      trades.push(...tradesOf(statement, facts));
      paying.push({ statement, factsOf: facts, dates: { from: start ?? '', to: on } });
    }
    // Two accounts holding the same stock: one holding
    account.holdings = [...account.holdings.reduce((all, h) => {
      const same = all.get(h.id);
      all.set(h.id, same ? { ...same, qty: same.qty + h.qty, lots: same.lots.length && h.lots.length ? [...same.lots, ...h.lots] : [] } : h);
      return all;
    }, new Map<string, BookHolding>()).values()];
    account.covered = from && from <= to ? [{ from, to }] : [];
    return { account, trades, dividends: dividendsOf(paying) };
  } catch (error) {
    if (error instanceof Incomplete) return null;
    throw error;
  }
}
