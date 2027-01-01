import type { TaxInputs } from '../api/types.ts';

/** What the owner types in, and what a statement told us. Every field is checked, here and in copies. */

export const emptyInputs = (): TaxInputs => ({ losses: [], otherIncome: [], dividends: [], rates: [], instruments: [], statements: [] });

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
type Check = (v: unknown) => boolean;
const shape = (fields: Record<string, Check>): Check => (v) =>
  record(v) && Object.keys(v).length === Object.keys(fields).length && Object.entries(fields).every(([k, check]) => Object.hasOwn(v, k) && check(v[k]));
const year: Check = (v) => Number.isInteger(v) && (v as number) >= 2000 && (v as number) <= 2100;
const amount: Check = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e12;
const country: Check = (v) => typeof v === 'string' && /^[A-Z]{2}$/.test(v);
const currency: Check = (v) => typeof v === 'string' && /^[A-Z]{3}$/.test(v) && v !== 'XXX';
const day: Check = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(v));
const nullable = (check: Check): Check => (v) => v === null || check(v);
const whole: Check = (v) => Number.isInteger(v) && (v as number) >= 0;
const text: Check = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200;

/** Whatever the fields in `more`, which older records don't have, each one present or not */
const withSome = (fields: Record<string, Check>, more: Record<string, Check>): Check => (v) =>
  record(v) && shape({ ...fields, ...Object.fromEntries(Object.entries(more).filter(([k]) => Object.hasOwn(v, k))) })(v);
const long: Check = (v) => typeof v === 'string' && v.length > 0 && v.length <= 100_000;

/** Rows of a list, no two with the same key. */
const rows = <T>(check: Check, key: (row: T) => string): Check => (v) =>
  Array.isArray(v) && v.length <= 10_000 && v.every(check) && new Set((v as T[]).map(key)).size === v.length;

const checks: { [K in keyof TaxInputs]: Check } = {
  losses: rows<TaxInputs['losses'][number]>(
    (v) =>
      shape({ year, country, amount, leftAtStartOf: nullable(year) })(v) &&
      (v as TaxInputs['losses'][number]).amount > 0 &&
      ((v as TaxInputs['losses'][number]).leftAtStartOf ?? 2101) > (v as TaxInputs['losses'][number]).year,
    (l) => `${l.year}:${l.country}`,
  ),
  otherIncome: rows<TaxInputs['otherIncome'][number]>(shape({ year, amount }), (o) => String(o.year)),
  dividends: rows<TaxInputs['dividends'][number]>(
    shape({ year, country, currency, gross: amount, withheld: amount }),
    (d) => `${d.year}:${d.country}:${d.currency}`,
  ),
  rates: rows<TaxInputs['rates'][number]>(
    (v) => shape({ year, currency, rate: amount })(v) && (v as { rate: number }).rate > 0 && (v as { currency: string }).currency !== 'RON',
    (r) => `${r.year}:${r.currency}`,
  ),
  instruments: rows<TaxInputs['instruments'][number]>(
    shape({ holding: text, kind: nullable((v) => ['share', 'fund', 'option', 'cfd', 'crypto'].includes(v as string)), country: nullable(country) }),
    (i) => i.holding,
  ),
  statements: rows<TaxInputs['statements'][number]>(
    // `unreadable` only when there were any, so what was saved before still passes
    withSome(
      { from: day, to: day, trades: whole },
      { unreadable: (v) => whole(v) && (v as number) > 0, ids: (v) => Array.isArray(v) && v.length <= 100_000 && v.every(text) },
    ),
    (s) => `${s.from}:${s.to}`,
  ),
  answers: rows<NonNullable<TaxInputs['answers']>[number]>(shape({ key: long, same: (v) => typeof v === 'boolean' }), (a) => a.key),
};

export function checkInputs(value: unknown): value is TaxInputs {
  // There are no answers until the first one
  const { answers, ...needed } = checks;
  return record(value) && withSome(needed, { answers: answers! })(value);
}
