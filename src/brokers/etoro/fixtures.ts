/** Invented eToro answers in the documented shape, for tests only. */
import type { Fetch } from '../http.ts';

const position = (over: Record<string, unknown>, pnl: Record<string, unknown> = {}) => ({
  positionID: 1,
  instrumentID: 101,
  openDateTime: '2026-03-02T10:00:00Z',
  openRate: 100,
  openConversionRate: 1,
  units: 2,
  amount: 200,
  leverage: 1,
  isBuy: true,
  settlementTypeID: 1,
  mirrorID: 0,
  unrealizedPnL: { pnL: 20, closeRate: 110, closeConversionRate: 1, exposureInAccountCurrency: 220 },
  ...over,
  ...pnl,
});

export const portfolio = () => ({
  clientPortfolio: {
    credit: 300,
    accountCurrencyId: 1,
    ordersForOpen: [{ mirrorID: 0, amount: 50 }],
    orders: [],
    positions: [
      position({}),
      position({ positionID: 2, openRate: 90, openDateTime: '2025-05-05T10:00:00Z', units: 1, amount: 90 }, { unrealizedPnL: { pnL: 20, closeRate: 110, closeConversionRate: 1 } }),
      // A short CFD on the same stock
      position({ positionID: 3, isBuy: false, settlementTypeID: 0, units: 3, amount: 66, leverage: 5 }, { unrealizedPnL: { pnL: -30, closeRate: 110, closeConversionRate: 1 } }),
      // Germany, in euros
      position({ positionID: 4, instrumentID: 102, openRate: 50, openConversionRate: 1.1, units: 4, amount: 220 }, { unrealizedPnL: { pnL: 30, closeRate: 55, closeConversionRate: 1.15, exposureInAccountCurrency: 253 } }),
      // Bitcoin
      position({ positionID: 5, instrumentID: 103, openRate: 80000, units: 0.01, amount: 800 }, { unrealizedPnL: { pnL: 100, closeRate: 90000, closeConversionRate: 1 } }),
    ],
    mirrors: [
      {
        mirrorID: 7,
        parentUsername: 'invented_trader',
        availableAmount: 25,
        closedPositionsNetProfit: 5,
        positions: [position({ positionID: 6, units: 1, amount: 100, mirrorID: 7 })],
      },
    ],
  },
});

export const history = [
  { positionId: 50, instrumentId: 101, isBuy: true, leverage: 1, units: 2, openRate: 80, openTimestamp: '2026-01-02T10:00:00Z', closeRate: 95, closeTimestamp: '2026-02-02T10:00:00Z', netProfit: 30, investment: 160, fees: 1 },
  { positionId: 51, instrumentId: 555, isBuy: false, leverage: 1, units: 1, openRate: 10, openTimestamp: '2026-01-02T10:00:00Z', closeRate: 8, closeTimestamp: '2026-02-03T10:00:00Z', netProfit: 2.5, investment: 12.5, fees: 0 },
];

export const instruments = {
  instrumentDisplayDatas: [
    { instrumentID: 101, instrumentDisplayName: 'Acme Corp', symbolFull: 'ACME', exchangeID: 4, instrumentTypeID: 5 },
    { instrumentID: 102, instrumentDisplayName: 'Muster AG', symbolFull: 'MUS.DE', exchangeID: 6, instrumentTypeID: 5 },
    { instrumentID: 103, instrumentDisplayName: 'Bitcoin', symbolFull: 'BTC', exchangeID: 8, instrumentTypeID: 10 },
  ],
};
export const exchanges = { exchangeInfo: [{ exchangeID: 4, exchangeDescription: 'Nasdaq' }, { exchangeID: 6, exchangeDescription: 'FRA Xetra' }, { exchangeID: 8, exchangeDescription: 'Digital Currency' }] };
export const types = { instrumentTypes: [{ instrumentTypeID: 5, instrumentTypeDescription: 'Stocks' }, { instrumentTypeID: 10, instrumentTypeDescription: 'Crypto' }] };
export const me = { realCid: 4242, firstName: 'Invented', lastName: 'Person', dateOfBirth: '1990-01-01' };
export const breakdown = { positions: [{ instrumentId: 101, assetCurrency: 'USD' }, { instrumentId: 102, assetCurrency: 'EUR' }, { instrumentId: 103, assetCurrency: 'USD' }] };

export type Answers = Partial<Record<'pnl' | 'history' | 'instruments' | 'exchanges' | 'types' | 'me' | 'breakdown', unknown>>;

export interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
}

/** A number is a status; an Error is a network failure; a string is sent as it is; a function gets the address. */
export function fakeEtoro(over: Answers = {}) {
  const calls: Call[] = [];
  const answers = { pnl: portfolio(), history, instruments, exchanges, types, me, breakdown, ...over };
  const which = (url: string): keyof Answers =>
    url.includes('/real/pnl') ? 'pnl'
    : url.includes('/trade/history') ? 'history'
    : url.includes('/instrument-types') ? 'types'
    : url.includes('/exchanges') ? 'exchanges'
    : url.includes('/instrument-breakdown') ? 'breakdown'
    : url.includes('/market-data/instruments') ? 'instruments'
    : 'me';
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers });
    const given = answers[which(url)];
    const answer = typeof given === 'function' ? given(url) : given;
    if (answer instanceof Error) throw answer;
    if (typeof answer === 'number') return { status: answer, text: async () => '' };
    return { status: 200, text: async () => (typeof answer === 'string' ? answer : JSON.stringify(answer)) };
  };
  return { fetch, calls };
}
