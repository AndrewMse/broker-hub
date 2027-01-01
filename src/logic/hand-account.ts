import type { BrokerId } from '../api/types.ts';
import type { BookHolding, Lot } from '../book/types.ts';
import type { Listing } from '../prices/types.ts';
import { readNumber, readPositiveNumber, type ConfirmedNumber } from './numbers.ts';

export const COMMON_CURRENCIES = ['RON', 'EUR', 'USD', 'GBP'] as const;

export function localIsoDate(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

const KNOWN_CURRENCIES: Set<string> | null =
  typeof Intl.supportedValuesOf === 'function' ? new Set(Intl.supportedValuesOf('currency')) : null;

export function validateCurrencyCode(raw: string): { ok: true; code: string } | { ok: false; message: string } {
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) {
    return { ok: false, message: 'Enter a 3-letter currency code such as RON, EUR or USD.' };
  }
  if (KNOWN_CURRENCIES && !KNOWN_CURRENCIES.has(code)) {
    return { ok: false, message: `“${code}” isn’t a recognised currency code.` };
  }
  try {
    new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).format(1);
    return { ok: true, code };
  } catch {
    return { ok: false, message: `“${code}” isn’t a recognised currency code.` };
  }
}

export function validatePurchaseDate(
  raw: string,
  _broker: BrokerId,
  today: string,
): { ok: true; date: string | null } | { ok: false; message: string } {
  const text = raw.trim();
  if (!text) {
    return { ok: true, date: null };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return { ok: false, message: 'Use YYYY-MM-DD for the purchase date, for example 2025-08-14.' };
  }
  const [y, m, d] = text.split('-').map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) {
    return { ok: false, message: 'That purchase date isn’t a real calendar day.' };
  }
  if (text > today) {
    return { ok: false, message: 'Purchase date cannot be in the future.' };
  }
  return { ok: true, date: text };
}

export interface LotDraft {
  id: string;
  shares: string;
  sharesConfirmed?: ConfirmedNumber | null;
  price: string;
  priceConfirmed?: ConfirmedNumber | null;
  boughtOn: string;
}

export interface HoldingDraft {
  id: string;
  code: string;
  isin: string | null;
  name: string;
  exchange: string;
  currency: string;
  listingType: Listing['type'];
  /** Preserves original non-CFD form ('etf', 'crypto', 'bond', 'other') when editing. */
  realForm?: Exclude<BookHolding['form'], 'cfd' | 'option'>;
  exposureKind: 'real' | 'cfd';
  direction: 'long' | 'short';
  moneyIn: string;
  moneyInConfirmed?: ConfirmedNumber | null;
  lots: LotDraft[];
  stated: BookHolding['stated'];
  /** The saved quantity, kept while the purchases still add up to it: adding them again can differ in the last decimal */
  keptQty?: number;
}

export interface LotFieldErrors {
  shares?: string;
  sharesChoices?: [number, number];
  price?: string;
  priceChoices?: [number, number];
  boughtOn?: string;
}

export interface HoldingValidationErrors {
  listing?: string;
  currency?: string;
  moneyIn?: string;
  moneyInChoices?: [number, number];
  lots: Record<string, LotFieldErrors>;
}

export function hasHoldingErrors(errors: HoldingValidationErrors): boolean {
  return Boolean(errors.listing || errors.currency || errors.moneyIn || Object.keys(errors.lots).length > 0);
}

function realFormFor(draft: HoldingDraft): Exclude<BookHolding['form'], 'cfd' | 'option'> {
  if (draft.realForm) return draft.realForm;
  if (draft.listingType === 'etf') return 'etf';
  if (draft.listingType === 'crypto') return 'crypto';
  return 'share';
}

export function validateHoldingDraft(
  draft: HoldingDraft,
  broker: BrokerId,
  today: string,
): { ok: true; holding: BookHolding } | { ok: false; errors: HoldingValidationErrors } {
  const errors: HoldingValidationErrors = { lots: {} };

  const name = draft.name.trim();
  const code = draft.code.trim().toUpperCase();
  if (!name && !code) {
    errors.listing = 'Pick a stock from search, or type its name and code.';
  }

  const currencyCheck = validateCurrencyCode(draft.currency);
  if (!currencyCheck.ok) {
    errors.currency = draft.currency.trim() ? currencyCheck.message : 'Choose the currency this is priced in.';
  }

  let moneyInValue: number | null = null;
  if (draft.exposureKind === 'cfd') {
    const check = readPositiveNumber(draft.moneyIn, 'Money put in', draft.moneyInConfirmed);
    if (!check.ok) {
      errors.moneyIn = check.message;
      if (check.choices) errors.moneyInChoices = check.choices;
    } else {
      moneyInValue = check.value;
    }
  }

  const sign = draft.exposureKind === 'cfd' && draft.direction === 'short' ? -1 : 1;
  const builtLots: Lot[] = [];

  if (draft.lots.length === 0) {
    errors.listing = errors.listing ?? 'Add at least one purchase.';
  }

  for (const lot of draft.lots) {
    const lotErr: LotFieldErrors = {};
    const sharesCheck = readPositiveNumber(lot.shares, 'Number of shares', lot.sharesConfirmed);
    if (!sharesCheck.ok) {
      lotErr.shares = sharesCheck.message;
      if (sharesCheck.choices) lotErr.sharesChoices = sharesCheck.choices;
    }

    const priceCheck = readPositiveNumber(lot.price, 'Price paid', lot.priceConfirmed);
    if (!priceCheck.ok) {
      lotErr.price = priceCheck.message;
      if (priceCheck.choices) lotErr.priceChoices = priceCheck.choices;
    }

    const dateCheck = validatePurchaseDate(lot.boughtOn, broker, today);
    if (!dateCheck.ok) {
      lotErr.boughtOn = dateCheck.message;
    }

    if (lotErr.shares || lotErr.price || lotErr.boughtOn) {
      errors.lots[lot.id] = lotErr;
    } else if (sharesCheck.ok && priceCheck.ok && dateCheck.ok) {
      builtLots.push({
        boughtOn: dateCheck.date,
        qty: sharesCheck.value * sign,
        price: priceCheck.value,
      });
    }
  }

  if (hasHoldingErrors(errors) || !currencyCheck.ok) {
    return { ok: false, errors };
  }

  const added = builtLots.reduce((s, l) => s + l.qty, 0);
  const kept = draft.keptQty;
  const qty = kept !== undefined && Math.abs(added - kept) <= 1e-9 * Math.max(1, Math.abs(kept)) ? kept : added;
  const form: BookHolding['form'] = draft.exposureKind === 'cfd' ? 'cfd' : realFormFor(draft);

  const isin = draft.isin?.trim() || null;

  return {
    ok: true,
    holding: {
      id: draft.id,
      broker,
      code: code || null,
      isin,
      name: name || code,
      form,
      qty,
      currency: currencyCheck.code,
      lots: builtLots,
      moneyIn: draft.exposureKind === 'cfd' ? moneyInValue : null,
      option: null,
      stated: draft.stated,
    },
  };
}

export function draftFromHolding(h: BookHolding): HoldingDraft {
  const isCfd = h.form === 'cfd';
  const isShort = h.qty < 0;
  const realForm = h.form !== 'cfd' && h.form !== 'option' ? h.form : undefined;
  const listingType: Listing['type'] = h.form === 'etf' ? 'etf' : h.form === 'crypto' ? 'crypto' : 'stock';
  const lots: LotDraft[] =
    h.lots.length > 0
      ? h.lots.map((l, index) => {
          const shares = String(Math.abs(l.qty));
          const price = String(l.price);
          return {
            id: `${h.id}-lot-${index}`,
            shares,
            sharesConfirmed: { forText: shares, value: Math.abs(l.qty) },
            price,
            priceConfirmed: { forText: price, value: l.price },
            boughtOn: l.boughtOn ?? '',
          };
        })
      : [
          {
            id: `${h.id}-lot-0`,
            shares: String(Math.abs(h.qty)),
            sharesConfirmed: { forText: String(Math.abs(h.qty)), value: Math.abs(h.qty) },
            price: '',
            boughtOn: '',
          },
        ];

  const moneyInText = h.moneyIn !== null ? String(h.moneyIn) : '';

  return {
    id: h.id,
    code: h.code ?? '',
    isin: h.isin,
    name: h.name,
    exchange: '',
    currency: h.currency,
    listingType,
    realForm,
    exposureKind: isCfd ? 'cfd' : 'real',
    direction: isCfd && isShort ? 'short' : 'long',
    moneyIn: moneyInText,
    moneyInConfirmed: h.moneyIn !== null ? { forText: moneyInText, value: h.moneyIn } : null,
    lots,
    stated: h.stated,
    keptQty: h.qty,
  };
}

const sameFigures = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => sameFigures((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

/**
 * Why a saved holding can't be edited here, in the owner's words, or null when it can. Editing is
 * only offered when saving without a change would leave the holding exactly as it is.
 */
export function editProblem(h: BookHolding, today: string): string | null {
  if (h.option) return 'Options can’t be edited by hand yet.';
  if (h.form !== 'cfd' && h.qty < 0) return 'You sold this before buying it. Editing it here would turn it into something you own.';
  if (h.form !== 'cfd' && h.moneyIn !== null) return 'Part of this was bought with borrowed money, which editing here would lose.';
  if (h.form === 'cfd' && h.moneyIn === null) return 'The money put into this CFD isn’t known, so it can’t be edited here.';
  if (!h.lots.length) return 'What you paid for this isn’t known, so it can’t be edited here.';
  const again = validateHoldingDraft(draftFromHolding(h), h.broker, today);
  return again.ok && sameFigures(again.holding, h) ? null : 'These figures can’t be edited here without changing them.';
}

export interface CashDraftValidation {
  ok: true;
  entry: { currency: string; amount: number };
}

export type CashDraftOutcome =
  | CashDraftValidation
  | { ok: false; currencyError?: string; amountError?: string; amountChoices?: [number, number] };

function readCash(raw: string, confirmed?: ConfirmedNumber | null): { ok: true; value: number } | { ok: false; message: string; choices?: [number, number] } {
  const parsed = readNumber(raw, confirmed);
  if (parsed.status === 'ok') return { ok: true, value: parsed.value };
  if (parsed.status === 'ambiguous') return { ok: false, message: 'Choose which number you meant for cash amount.', choices: parsed.choices };
  return { ok: false, message: parsed.status === 'empty' ? 'Enter cash amount.' : 'Cash amount isn’t a clear number.' };
}

export function validateCashEntry(currencyRaw: string, amountRaw: string, confirmed?: ConfirmedNumber | null): CashDraftOutcome {
  const currencyCheck = validateCurrencyCode(currencyRaw);
  // Negative is borrowed money, and zero is a balance too
  const amountCheck = readCash(amountRaw, confirmed);
  if (currencyCheck.ok && amountCheck.ok) {
    return { ok: true, entry: { currency: currencyCheck.code, amount: amountCheck.value } };
  }
  return {
    ok: false,
    currencyError: currencyCheck.ok ? undefined : currencyCheck.message,
    amountError: amountCheck.ok ? undefined : amountCheck.message,
    amountChoices: !amountCheck.ok ? amountCheck.choices : undefined,
  };
}
