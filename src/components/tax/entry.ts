import { readNumber, type ConfirmedNumber } from '../../logic/numbers.ts';

/** Reading what is typed into the tax forms. */

export type Amount =
  | { status: 'ok'; value: number }
  | { status: 'empty' }
  | { status: 'ambiguous'; choices: number[] }
  | { status: 'error'; message: string };

/** An amount of money or a rate. `positive` refuses 0, which otherwise says "none". */
export function readAmount(text: string, { positive = false, confirmed = null as ConfirmedNumber | null } = {}): Amount {
  const read = readNumber(text, confirmed);
  if (read.status === 'empty') return read;
  if (read.status === 'invalid') return { status: 'error', message: 'That isn’t a clear number.' };
  if (read.status === 'ambiguous') return { status: 'ambiguous', choices: read.choices };
  if (read.value < 0) return { status: 'error', message: 'Enter it without a minus sign.' };
  if (positive && read.value === 0) return { status: 'error', message: 'It must be above zero.' };
  if (read.value > 1e12) return { status: 'error', message: 'That number is too large.' };
  return { status: 'ok', value: read.value };
}

/** Two letters, such as US. Null otherwise. */
export function readCountry(text: string) {
  const code = text.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/** Three letters, such as USD. Null otherwise. */
export function readCurrency(text: string) {
  const code = text.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) && code !== 'XXX' ? code : null;
}

/** A year from 2000 up to `last`. Null otherwise. */
export function readYear(text: string, last: number) {
  const year = /^\d{4}$/.test(text.trim()) ? Number(text.trim()) : 0;
  return year >= 2000 && year <= last ? year : null;
}
