/** The safety limits in words, how close the account is to each, and checks on what is typed. Pure. */
import { money } from '../../lib/format.ts';
import type { Limits } from '../../practice/types.ts';

export type LimitKey = Exclude<keyof Limits, 'on'>;

export interface LimitRule {
  key: LimitKey;
  label: string;
  unit: 'money' | 'count' | 'percent';
  /** The largest that can be typed, in the typed unit */
  max: number;
  meaning: string;
}

export const limitRules: LimitRule[] = [
  { key: 'orderAmount', label: 'Most money in one order', unit: 'money', max: 1e9, meaning: 'An order that opens or adds to something is refused if it is worth more than this.' },
  { key: 'positionQty', label: 'Most of one thing', unit: 'count', max: 1e9, meaning: 'An order is refused if it would leave you with more than this many shares, or contracts, of one stock or option.' },
  { key: 'dailyLoss', label: 'Most you can lose in a day', unit: 'money', max: 1e9, meaning: 'Counts what you closed today, New York time, before fees, not price drops in what you still hold. Once you have lost more than this, new orders are refused until tomorrow.' },
  { key: 'stockShare', label: 'Most in one stock or option', unit: 'percent', max: 1000, meaning: 'The largest part of your total that one stock, or one option, may be.' },
  { key: 'invested', label: 'Most invested in total', unit: 'percent', max: 1000, meaning: 'Everything you hold added up, sold options counted too, compared with your total. It can be above 100%.' },
  { key: 'direction', label: 'Most riding on prices going one way', unit: 'percent', max: 1000, meaning: 'What you bought minus what you sold, at today’s prices, compared with your total.' },
];

const plain = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 4 });

/** A saved figure as shown. Percentages are saved as fractions. */
export function show(rule: LimitRule, value: number) {
  if (rule.unit === 'money') return money(value, 'USD');
  return rule.unit === 'percent' ? `${plain(value * 100)}%` : plain(value);
}

export const typedOf = (rule: LimitRule, value: number) => String(Number((rule.unit === 'percent' ? value * 100 : value).toFixed(4)));
export const savedOf = (rule: LimitRule, typed: number) => (rule.unit === 'percent' ? typed / 100 : typed);

/** What is wrong with a typed figure, or null */
export function typedProblem(rule: LimitRule, typed: number) {
  if (!(typed > 0)) return 'Enter a number above 0.';
  if (typed > rule.max) return `Enter at most ${plain(rule.max)}.`;
  return null;
}

/** Raising a limit lets more through, so it is asked about first. */
export const loosens = (from: number, to: number) => to > from;

export interface Usage {
  lossToday: number;
  largestQty: number;
  largestShare: number | null;
  invested: number | null;
  direction: number | null;
}

/** How close the account is. `word` is empty when there is nothing to compare. */
export function closeness(rule: LimitRule, limit: number, usage: Usage): { text: string; word: string } {
  if (rule.key === 'orderAmount') return { text: 'Checked on each order.', word: '' };
  const value = {
    positionQty: usage.largestQty,
    dailyLoss: usage.lossToday,
    stockShare: usage.largestShare,
    invested: usage.invested,
    direction: usage.direction,
  }[rule.key];
  if (value === null) return { text: 'Now: unknown, because a price is missing or nothing is left in the account.', word: '' };
  // A hair of rounding isn't "over"
  const word = value > limit + 1e-9 ? 'Over your limit' : value >= limit - 1e-9 ? 'At your limit' : value >= limit * 0.8 ? 'Close to your limit' : 'Within your limit';
  const now = rule.unit === 'percent' ? `${plain(Math.round(value * 1000) / 10)}%` : show(rule, value);
  return { text: `Now: ${now}`, word };
}
