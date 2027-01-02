import type { BookData } from '../book/types.ts';

export const copyFormat = 'broker-hub-copy';
export const copyVersion = 1;
export const maxCopyBytes = 16 * 1024 * 1024;

export class CopyError extends Error {}

type Check = (value: unknown) => boolean;
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
/** Exactly these fields. `optional` ones may be left out, as copies made before them do. */
const shape = (fields: Record<string, Check>, optional: Record<string, Check> = {}): Check => (v) =>
  record(v) && Object.entries(fields).every(([key]) => Object.hasOwn(v, key)) &&
  Object.entries(v).every(([key, value]) => (Object.hasOwn(fields, key) ? fields[key](value) : Object.hasOwn(optional, key) && optional[key](value)));
const oneOf = (...values: string[]): Check => (v) => typeof v === 'string' && values.includes(v);
const nullable = (check: Check): Check => (v) => v === null || check(v);
const array = (check: Check): Check => (v) => Array.isArray(v) && v.every(check);
const text: Check = (v) => typeof v === 'string' && v.trim().length > 0;
const finite: Check = (v) => typeof v === 'number' && Number.isFinite(v);
const currency: Check = (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v);
const broker = oneOf('ibkr', 'etoro', 'xtb');
const bool: Check = (v) => typeof v === 'boolean';

export function validDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const date = new Date(v);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === v;
}

/** A broker's own time can come without a time zone. */
const dateOrMoment: Check = (v) => validDay(v) ||
  (typeof v === 'string' && validDay(v.slice(0, 10)) &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.test(v) &&
    Number.isFinite(Date.parse(v)));

const lot = shape({ boughtOn: nullable(validDay), qty: finite, price: finite }, { boughtAt: dateOrMoment });
const form = oneOf('share', 'etf', 'cfd', 'option', 'crypto', 'bond', 'other');
const option = shape({
  kind: oneOf('put', 'call'), strike: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
  // Not always a whole number: some futures options count in fractions
  expiry: validDay, multiplier: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
});
const holding = shape({
  id: text, broker, code: nullable(text), isin: nullable(text), name: text,
  form,
  qty: finite, currency, lots: array(lot), moneyIn: nullable(finite), option: nullable(option),
  stated: nullable(shape({ price: finite, on: dateOrMoment })),
});
const account = shape({
  broker, source: oneOf('typed', 'connected'), asOf: dateOrMoment,
  cash: array(shape({ currency, amount: finite })), holdings: array(holding),
}, { covered: array(shape({ from: validDay, to: validDay })) });
const tradeOption = shape({
  underlying: nullable(text), code: nullable(text), symbol: nullable(text), kind: oneOf('put', 'call'),
  strike: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0, expiry: validDay,
  multiplier: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0,
});
const trade = shape({
  id: text, broker, holding: text, form: nullable(form), at: dateOrMoment, qty: finite, price: finite, fee: nullable(finite),
  currency, realized: nullable(finite), country: nullable(text),
}, { name: text, option: tradeOption, how: oneOf('assigned', 'exercised', 'expired'), closes: (v) => v === true });
const dividend = shape({
  id: text, broker, holding: text, paidOn: validDay, gross: finite, withheld: finite, currency, country: nullable(text),
}, { name: text });
const dayTotal = shape({ day: validDay, currency, total: finite, changed: bool });
const reportDay: Check = (v) => v === '' || validDay(v);
const paymentRow = shape({ gross: finite, withheld: finite, from: reportDay, to: reportDay }, { on: validDay });
/** With the lines it adds up, which older copies don't have */
const paidDividend: Check = (v) => {
  if (!record(v)) return false;
  const { rows = [], unsure = true, ...rest } = v;
  return dividend(rest) && array(paymentRow)(rows) && unsure === true;
};
const bookShape = shape({ accounts: array(account), trades: array(trade), dividends: array(paidDividend), totals: array(dayTotal) });
const unique = <T>(items: T[], key: (item: T) => string) => new Set(items.map(key)).size === items.length;

function checkBook(data: unknown): asserts data is BookData {
  if (!bookShape(data)) throw new CopyError('Some holdings or history in this copy are invalid.');
  const b = data as BookData;
  if (!unique(b.accounts, (a) => a.broker) ||
      !unique(b.trades, (t) => `${t.broker}:${t.id}`) ||
      !unique(b.dividends, (d) => `${d.broker}:${d.id}`) ||
      !unique(b.totals, (t) => `${t.day}:${t.currency}`) ||
      !b.accounts.every((a) => unique(a.cash, (c) => c.currency) &&
        unique(a.holdings, (h) => h.id) &&
        a.holdings.every((h) => h.broker === a.broker && (h.option === null || h.form === 'option')))) {
    throw new CopyError('This copy has duplicate entries or holdings under the wrong broker.');
  }
}

export interface CopyPart {
  name: string;
  label: string;
  /** Only return data intended for a readable copy. */
  read(): Promise<unknown>;
  /** Check every field, including that there are no private or unexpected fields. */
  check: Check;
  empty(): unknown;
}

export interface CheckedCopy {
  madeAt: string;
  book: BookData;
  parts: Record<string, unknown>;
  includedParts: string[];
  missingParts: string[];
}

export function checkCopy(text: string, modules: readonly CopyPart[], standIn = false): CheckedCopy {
  // Count UTF-8 bytes as well when the source is a string made in the app.
  if (text.length > maxCopyBytes || new TextEncoder().encode(text).byteLength > maxCopyBytes) {
    throw new CopyError('This copy is too large to open.');
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new CopyError('This copy is damaged or incomplete.');
  }
  const format = standIn ? `${copyFormat}-test` : copyFormat;
  if (!record(data) || (data.format !== copyFormat && data.format !== `${copyFormat}-test`)) {
    throw new CopyError('This file isn’t a Broker Hub copy.');
  }
  if (data.format !== format) throw new CopyError('This copy was made in a different data mode.');
  if (typeof data.version === 'number' && data.version > copyVersion) throw new CopyError('This copy needs a newer version of Broker Hub.');
  if (typeof data.version === 'number' && data.version < copyVersion) throw new CopyError('This copy uses an older format that can’t be opened.');
  if (data.version !== copyVersion || !shape({ format: oneOf(format), version: finite, madeAt: dateOrMoment, book: record, parts: record })(data) ||
      typeof data.madeAt !== 'string' || validDay(data.madeAt) || !record(data.parts)) {
    throw new CopyError('This copy is damaged or incomplete.');
  }
  checkBook(data.book);
  if (Object.keys(data.parts).some((name) => !modules.some((part) => part.name === name))) {
    throw new CopyError('This copy contains data that this version of Broker Hub can’t read.');
  }
  const parts: Record<string, unknown> = Object.create(null);
  const includedParts: string[] = [];
  const missingParts: string[] = [];
  for (const part of modules) {
    const hasData = Object.hasOwn(data.parts, part.name);
    const value = hasData ? data.parts[part.name] : part.empty();
    if (!part.check(value)) throw new CopyError(`The ${part.label} data in this copy is invalid.`);
    if (hasData) includedParts.push(part.label);
    else missingParts.push(part.label);
    parts[part.name] = value;
  }
  return { madeAt: data.madeAt, book: data.book, parts, includedParts, missingParts };
}

export function makeCopy(book: BookData, madeAt: string, parts: Record<string, unknown>, modules: readonly CopyPart[], standIn = false) {
  checkBook(book); // JSON would silently turn Infinity into null.
  for (const part of modules) {
    if (!Object.hasOwn(parts, part.name) || !part.check(parts[part.name])) throw new CopyError(`Couldn’t read ${part.label} for this copy.`);
  }
  const text = JSON.stringify({ format: standIn ? `${copyFormat}-test` : copyFormat, version: copyVersion, madeAt, book, parts }, null, 2);
  checkCopy(text, modules, standIn);
  return text;
}
