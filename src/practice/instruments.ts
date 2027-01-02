/** Names, keys and money for what can be traded. Pure. */
import { newYorkDay } from '../logic/options.ts';
import type { Instrument } from './types.ts';

export const multiplierOf = (i: Instrument) => (i.kind === 'option' ? 100 : 1);

/** One string per thing held. Also the order expiries on one date are settled in. */
export const keyOf = (i: Instrument) =>
  i.kind === 'share' ? i.symbol : `${i.symbol} ${i.expiry} ${i.right === 'call' ? 'C' : 'P'} ${i.strike}`;

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayName = (day: string) => `${Number(day.slice(8, 10))} ${months[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/** Up to four decimals, without trailing zeros */
export const amountText = (n: number) => String(Number(n.toFixed(4)));

const dollars = (n: number) =>
  `${n < 0 ? '-' : ''}$${Math.abs(n)
    .toFixed(2)
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
export const moneyText = dollars;
/** A price per share as it is booked: to four decimals under $10. */
export const perShareText = (n: number) => (Math.abs(n) < 10 ? `$${n.toFixed(4).replace(/0{1,2}$/, '')}` : dollars(n));

/** "AAPL", or "AAPL $180 put, 15 Jan 2027" */
export const instrumentName = (i: Instrument) =>
  i.kind === 'share' ? i.symbol : `${i.symbol} $${amountText(i.strike)} ${i.right}, ${dayName(i.expiry)}`;

/** "3 AAPL shares", "1 AAPL $180 put, 15 Jan 2027 contract" */
export function quantityText(i: Instrument, qty: number) {
  const unit = i.kind === 'share' ? 'share' : 'contract';
  return `${amountText(qty)} ${unit}${qty === 1 ? '' : 's'} of ${instrumentName(i)}`;
}

const symbolPattern = /^[A-Z][A-Z0-9.-]{0,11}$/;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

export function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !dayPattern.test(v)) return false;
  const time = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === v;
}

export const isSymbol = (v: unknown): v is string => typeof v === 'string' && symbolPattern.test(v);

export function validInstrument(i: Instrument) {
  if (!i || !isSymbol(i.symbol)) return false;
  if (i.kind === 'share') return true;
  if (i.kind !== 'option' || (i.right !== 'put' && i.right !== 'call')) return false;
  if (!(Number.isFinite(i.strike) && i.strike > 0) || !isDay(i.expiry)) return false;
  return true;
}

/** No market is open on Saturday or Sunday, so nothing expires then. */
export const isWeekend = (day: string) => [0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay());

export const today = (now: Date) => newYorkDay(now);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
