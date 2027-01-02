import { estimateOption } from '../logic/options.ts';
import type { Right } from '../logic/options.ts';
import type { Listing, StockFacts } from '../prices/types.ts';

export const sharesPerContract = 100;
export const amount = (perShare: number, contracts = 1) => perShare * contracts * sharesPerContract;
export const supports = (listing: Listing) => listing.currency === 'USD' && listing.timezone === 'America/New_York'
  && (listing.type === 'stock' || listing.type === 'etf') && /^[A-Z][A-Z0-9-]*$/.test(listing.code);

function strikeStep(spot: number) {
  return spot < 25 ? 0.5 : spot < 100 ? 1 : spot < 200 ? 2.5 : spot < 500 ? 5 : 10;
}

export function strikes(right: Right, spot: number) {
  if (!(spot > 0) || !Number.isFinite(spot)) return [];
  const step = strikeStep(spot);
  const gap = Math.max(1, Math.round(spot * 0.02 / step)) * step;
  const middle = (right === 'put' ? Math.floor(spot / gap) : Math.ceil(spot / gap)) * gap;
  return Array.from({ length: 9 }, (_, i) => middle + (i - 1) * gap * (right === 'put' ? -1 : 1))
    .filter((strike) => strike > 0).sort((a, b) => a - b);
}

export function estimate(facts: StockFacts, right: Right, strike: number, expiry: string, now: Date) {
  if (!supports(facts.listing) || !facts.volatility1y || !expiry) return null;
  const value = estimateOption({ right, strike, expiry, now, spot: facts.price, volatility: facts.volatility1y });
  return value && value.years > 0 ? value : null;
}

/** The estimate to work anything out from. Null when there is none, or it is only the one cent floor. */
export const usable = (value: { price: number; belowFloor: boolean } | null) => (value && !value.belowFloor ? value.price : null);

export function pickStrike(facts: StockFacts, right: Right, expiry: string, now: Date, most = 0.2) {
  const step = strikeStep(facts.price);
  const put = right === 'put';
  const start = put ? Math.floor(facts.price / step) : Math.ceil(facts.price / step);
  for (let i = 0; i < 400; i++) {
    const strike = (start + (put ? -i : i)) * step;
    if (strike <= 0) break;
    const value = estimate(facts, right, strike, expiry, now);
    if (!value) break;
    if (value.chance <= most) return { strike, ...value };
  }
  return null;
}

export function strikeFacts(right: Right, spot: number, strike: number, premium: number, basis = spot) {
  const breakEven = (right === 'put' ? strike : basis) - premium;
  return {
    income: amount(premium),
    cash: right === 'put' ? amount(strike) : null,
    breakEven,
    incomeShare: premium / (right === 'put' ? strike : spot),
    cushion: (spot - breakEven) / spot,
    riseToSale: (strike - spot) / spot,
  };
}

export function payoff(right: Right, strike: number, premium: number, contracts: number, basis: number | null) {
  const combined = right === 'call' && basis !== null;
  const at = (spot: number) => amount(premium
    - Math.max(0, right === 'put' ? strike - spot : spot - strike)
    + (combined ? spot - basis : 0), contracts);
  const best = at(strike);
  const signedWorst = right === 'call' && !combined ? null : at(0);
  const even = combined && best < 0 ? null : right === 'put' ? strike - premium
    : combined ? basis - premium : strike + premium;
  return { at, best, signedWorst, even: even !== null && even >= 0 ? even : null };
}

export function roll(right: Right, contracts: number, strike: number, back: number | null, next: number | null, first: number | null) {
  const difference = back === null || next === null ? null : next - back;
  const retained = difference === null || first === null ? null : first + difference;
  return {
    buyBack: back === null ? null : amount(back, contracts),
    newIncome: next === null ? null : amount(next, contracts),
    each: difference === null ? null : amount(difference),
    total: difference === null ? null : amount(difference, contracts),
    effective: retained === null ? null : strike + (right === 'put' ? -retained : retained),
  };
}
