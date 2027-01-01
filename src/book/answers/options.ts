import type { Api } from '../../api/contract.ts';
import type { Currency, OpenOption, RealOptionsBook } from '../../api/types.ts';
import { hasExpired } from '../../logic/options.ts';
import type { Book, BookAccount, BookHolding } from '../types.ts';
import { optionDays } from './option-dates.ts';

/** Shares of the same listing or with the same ISIN, in the contract currency. */
function matches(share: BookHolding, option: BookHolding) {
  if (share.currency !== option.currency) return false;
  return (option.code !== null && share.code === option.code) ||
    (option.isin !== null && share.isin === option.isin);
}

function resultSoFar(h: BookHolding): number | null {
  if (!h.option || !h.stated || !h.lots.length) return null;
  let quantity = 0;
  let cost = 0;
  for (const lot of h.lots) {
    if (Math.sign(lot.qty) !== Math.sign(h.qty)) return null;
    quantity += lot.qty;
    cost += lot.qty * lot.price;
  }
  if (quantity !== h.qty) return null;
  const result = (h.qty * h.stated.price - cost) * h.option.multiplier;
  return Number.isFinite(result) ? result : null;
}

export function openOptions(accounts: BookAccount[], currency: Currency, now: Date): RealOptionsBook {
  const openPositions: OpenOption[] = [];
  for (const account of accounts) {
    const shares = account.holdings
      .filter((h) => h.form === 'share' || h.form === 'etf')
      .map((h) => ({ holding: h, left: Math.max(0, h.qty) }));
    const cash = new Map(account.cash.map((c) => [c.currency, Math.max(0, c.amount)]));
    const options = account.holdings.filter((h) => h.form === 'option' && h.qty !== 0).sort((a, b) =>
      (a.option?.expiry ?? '9999').localeCompare(b.option?.expiry ?? '9999') || a.id.localeCompare(b.id),
    );
    for (const h of options) {
      const daysToExpiry = optionDays(h, now);
      let cover: OpenOption['cover'] = null;
      if (h.qty < 0 && h.option && daysToExpiry !== null && daysToExpiry >= 0 && !hasExpired(h.option.expiry, now)) {
        const units = Math.abs(h.qty) * h.option.multiplier;
        if (h.option.kind === 'put') {
          const required = units * h.option.strike;
          if (Number.isFinite(required)) {
            const available = cash.get(h.currency);
            if (available !== undefined) {
              const covered = Math.min(required, available);
              cash.set(h.currency, available - covered);
              cover = { by: 'cash', required, covered };
            }
          }
        } else if (Number.isFinite(units) && (h.code || h.isin)) {
          let covered = 0;
          for (const pool of shares) {
            if (!matches(pool.holding, h)) continue;
            const used = Math.min(units - covered, pool.left);
            covered += used;
            pool.left -= used;
          }
          cover = { by: 'shares', required: units, covered };
        }
      }
      openPositions.push({
        id: h.id, broker: account.broker, name: h.name, code: h.code, currency: h.currency,
        right: h.option?.kind ?? null, strike: h.option?.strike ?? null, expiry: h.option?.expiry ?? null,
        daysToExpiry, quantity: h.qty, mark: h.stated?.price ?? null, markOn: h.stated?.on ?? null,
        result: resultSoFar(h), cover,
      });
    }
  }
  openPositions.sort((a, b) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999'));
  return {
    currency, openPositions, strategies: [],
    totals: { deltaDollars: 0, theta: 0, vega: 0, premiumOpen: 0, collateral: 0, openPnl: 0 },
  };
}

export const optionsAnswers = (book: Book): Partial<Api> => ({
  options: async (currency) => openOptions(await book.accounts(), currency, new Date()),
});
