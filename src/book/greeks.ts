/** Black-Scholes delta with no interest, as everywhere in the app. Pure. */

// Abramowitz and Stegun 26.2.17: good to seven decimal places
function normal(x: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const poly = t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = (Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI)) * poly;
  return x >= 0 ? 1 - tail : tail;
}

export const callDelta = (spot: number, strike: number, years: number, volatility: number) =>
  normal((Math.log(spot / strike) + (volatility * volatility * years) / 2) / (volatility * Math.sqrt(years)));

export const optionDelta = (kind: 'put' | 'call', spot: number, strike: number, years: number, volatility: number) =>
  callDelta(spot, strike, years, volatility) - (kind === 'put' ? 1 : 0);
