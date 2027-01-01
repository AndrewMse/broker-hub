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
    (v) => {
      const span = { from: day, to: day, trades: whole };
      return shape(span)(v) || (shape({ ...span, unreadable: whole })(v) && (v as { unreadable: number }).unreadable > 0);
    },
    (s) => `${s.from}:${s.to}`,
  ),
};

export function checkInputs(value: unknown): value is TaxInputs {
  return record(value) && Object.keys(value).length === Object.keys(checks).length && Object.entries(checks).every(([key, check]) => check(value[key]));
}
