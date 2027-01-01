/**
 * The Yahoo code of a broker's stock, only when the exchange settles which listing it is. Anything
 * else is null: the broker's own price is then used, and nothing is guessed.
 */

const us = ['NASDAQ', 'NYSE', 'ARCA', 'AMEX', 'BATS', 'IEX'];

const ibkrSuffix: Record<string, { suffix: string; currencies: string[] }> = {
  IBIS: { suffix: '.DE', currencies: ['EUR'] },
  IBIS2: { suffix: '.DE', currencies: ['EUR'] },
  LSE: { suffix: '.L', currencies: ['GBP'] },
  LSEETF: { suffix: '.L', currencies: ['GBP', 'USD'] },
  AEB: { suffix: '.AS', currencies: ['EUR'] },
  SBF: { suffix: '.PA', currencies: ['EUR'] },
  BVME: { suffix: '.MI', currencies: ['EUR'] },
  'BVME.ETF': { suffix: '.MI', currencies: ['EUR'] },
  BM: { suffix: '.MC', currencies: ['EUR'] },
  EBS: { suffix: '.SW', currencies: ['CHF'] },
  SFB: { suffix: '.ST', currencies: ['SEK'] },
  CPH: { suffix: '.CO', currencies: ['DKK'] },
  OSE: { suffix: '.OL', currencies: ['NOK'] },
  HEX: { suffix: '.HE', currencies: ['EUR'] },
  BVB: { suffix: '.RO', currencies: ['RON'] },
  TSE: { suffix: '.TO', currencies: ['CAD'] },
};

/** The currencies an exchange's shares trade in, null when it isn't known here */
export const currenciesAt = (exchange: string): string[] | null => (us.includes(exchange) ? ['USD'] : (ibkrSuffix[exchange]?.currencies ?? null));

export function yahooFromIbkr(symbol: string | null, exchange: string | null, currency: string): string | null {
  if (!symbol || !exchange) return null;
  // A share class is written "BRK B" at IBKR and "BRK-B" at Yahoo
  if (!/^[A-Z0-9]+( [A-Z])?\.?$/.test(symbol)) return null;
  const plain = symbol.replace(/\.$/, '').replace(' ', '-');
  if (us.includes(exchange)) return currency === 'USD' ? plain : null;
  const found = ibkrSuffix[exchange];
  return found && found.currencies.includes(currency) ? plain + found.suffix : null;
}

const etoroSuffix: { ends: string; exchange: RegExp; suffix: string; currency: string }[] = [
  { ends: '.L', exchange: /london|lse/i, suffix: '.L', currency: 'GBP' },
  { ends: '.DE', exchange: /xetra|frankfurt/i, suffix: '.DE', currency: 'EUR' },
  { ends: '.PA', exchange: /paris/i, suffix: '.PA', currency: 'EUR' },
  { ends: '.NV', exchange: /amsterdam/i, suffix: '.AS', currency: 'EUR' },
  { ends: '.MI', exchange: /milan|italiana/i, suffix: '.MI', currency: 'EUR' },
  { ends: '.HK', exchange: /hong kong/i, suffix: '.HK', currency: 'HKD' },
];

export function yahooFromEtoro(symbol: string, exchange: string, currency: string | null, crypto: boolean): string | null {
  if (currency === null) return null;
  if (crypto) return currency === 'USD' && /^[A-Z0-9]{2,10}$/.test(symbol) ? `${symbol}-USD` : null;
  if (/nasdaq|nyse/i.test(exchange)) return currency === 'USD' && /^[A-Z]{1,5}(\.[A-Z])?$/.test(symbol) ? symbol.replace('.', '-') : null;
  const found = etoroSuffix.find((s) => symbol.endsWith(s.ends) && s.exchange.test(exchange) && s.currency === currency);
  if (!found) return null;
  const plain = symbol.slice(0, -found.ends.length);
  return /^[A-Z0-9]+$/.test(plain) ? plain + found.suffix : null;
}
