/**
 * The one option estimate for the whole app: Black-Scholes, the volatility of one year of prices
 * (`StockFacts.volatility1y`), no interest, and the exact time left until 16:00 in New York on the
 * expiry date. All prices are per share. Pure: the time is passed in.
 */
import { inZone } from '../prices/parse.ts';

export type Right = 'put' | 'call';

const yearMs = 365.25 * 24 * 60 * 60 * 1000;
export const newYork = 'America/New_York';
/** Before expiry an option never costs less than this, as on a real market. */
export const lowestPrice = 0.01;

/** The day it is in New York. */
export const newYorkDay = (at: Date | string) => inZone(new Date(at).getTime() / 1000, newYork).date;

/** 16:00 in New York on that date, summer or winter. */
export function expiryMoment(expiry: string): Date {
  const summer = Date.parse(`${expiry}T20:00:00Z`);
  return new Date(inZone(summer / 1000, newYork).time === 16 * 3600 ? summer : summer + 60 * 60 * 1000);
}

/** From 16:00 in New York on the expiry date. A date that can't be read is never taken as passed. */
export const hasExpired = (expiry: string, now: Date) => Number.isFinite(Date.parse(expiry)) && expiryMoment(expiry) <= now;

/** Years until expiry; 0 from the moment it expires. */
export const yearsLeft = (expiry: string, now: Date) => Math.max(0, (expiryMoment(expiry).getTime() - now.getTime()) / yearMs);

// Abramowitz and Stegun 26.2.17: good to seven decimal places
function normal(x: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) * poly;
  return x >= 0 ? 1 - tail : tail;
}

export interface OptionInput {
  right: Right;
  strike: number;
  /** YYYY-MM-DD */
  expiry: string;
  /** The share price, or null when it isn't known */
  spot: number | null;
  /** As a fraction, from one year of price history; null without enough of it */
  volatility: number | null;
  now: Date;
}

export interface OptionEstimate {
  /** Per share. At and after expiry, only what it is past the strike. */
  price: number;
  /** How much the price moves when the share moves by 1 */
  delta: number;
  /** Chance of ending past the strike, as a fraction */
  chance: number;
  years: number;
  /** The estimate itself is under `lowestPrice`, and `price` is only that floor */
  belowFloor: boolean;
}

/** Null when there isn't enough to go on. Never a guess. */
export function estimateOption({ right, strike, expiry, spot, volatility, now }: OptionInput): OptionEstimate | null {
  if (spot === null || !(spot > 0) || !(strike > 0) || !Number.isFinite(spot) || !Number.isFinite(strike)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number.isFinite(Date.parse(expiry))) return null;
  const years = yearsLeft(expiry, now);
  const call = right === 'call';
  if (years <= 0) {
    const value = Math.max(0, call ? spot - strike : strike - spot);
    const past = value > 0 ? 1 : 0;
    return { price: value, delta: call ? past : -past || 0, chance: past, years: 0, belowFloor: false };
  }
  if (volatility === null || !(volatility > 0) || !Number.isFinite(volatility)) return null;
  const spread = volatility * Math.sqrt(years);
  const d1 = (Math.log(spot / strike) + (spread * spread) / 2) / spread;
  const d2 = d1 - spread;
  const value = call ? spot * normal(d1) - strike * normal(d2) : strike * normal(-d2) - spot * normal(-d1);
  return {
    price: Math.max(lowestPrice, value),
    delta: call ? normal(d1) : normal(d1) - 1,
    chance: call ? normal(d2) : normal(-d2),
    years,
    belowFloor: value < lowestPrice,
  };
}
