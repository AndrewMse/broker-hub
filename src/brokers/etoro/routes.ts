/**
 * Every address the app may call at eToro. All of them only read, all with GET, and a "Read" key
 * can't do anything else. No trading address belongs in this file.
 */
export const etoroBase = 'https://public-api.etoro.com';

export const etoroPaths = {
  portfolio: '/api/v1/trading/info/real/pnl',
  history: '/api/v1/trading/info/trade/history',
  instruments: '/api/v1/market-data/instruments',
  exchanges: '/api/v1/market-data/exchanges',
  instrumentTypes: '/api/v1/market-data/instrument-types',
  breakdown: '/api/v2/trading/info/instrument-breakdown',
  me: '/api/v1/me',
} as const;

export const etoroAddress = (path: keyof typeof etoroPaths, query: Record<string, string> = {}) => {
  const text = Object.entries(query)
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&');
  return etoroBase + etoroPaths[path] + (text ? `?${text}` : '');
};
