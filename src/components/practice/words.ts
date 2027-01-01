/** Figures as the practice page writes them. */
import { money, price, unknown } from '@/lib/format';

export const dollars = (n: number | null) => (n === null ? unknown : money(n, 'USD', { decimals: 2 }));
/** With its own "+": the phone's number formatting ignores the setting that adds it. */
export const signed = (n: number | null) =>
  n === null ? unknown : `${n >= 0.005 ? '+' : ''}${money(Math.abs(n) < 0.005 ? 0 : n, 'USD', { decimals: 2 })}`;
export const priceText = (n: number | null) => (n === null ? unknown : price(n, 'USD'));
export const toneOf = (n: number | null): 'gain' | 'loss' | 'ink' => (n === null || Math.abs(n) < 0.005 ? 'ink' : n > 0 ? 'gain' : 'loss');
