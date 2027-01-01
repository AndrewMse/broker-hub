import type { Broker, BrokerId } from '../api/types.ts';

/** The three real brokers. The sample data has its own list, so the two never share anything. */
export const brokerInfo: Record<BrokerId, Broker> = {
  ibkr: {
    id: 'ibkr',
    name: 'Interactive Brokers',
    shortName: 'IBKR',
    monogram: 'IB',
    brandColor: '#D71920',
    accountCurrency: 'EUR',
    country: 'Ireland',
    forms: ['share', 'etf', 'option', 'future', 'spot', 'crypto', 'bond'],
    features: ['fractional', 'shorting', 'margin'],
    taxedHere: false,
  },
  etoro: {
    id: 'etoro',
    name: 'eToro',
    shortName: 'eToro',
    monogram: 'eT',
    brandColor: '#13C636',
    accountCurrency: 'USD',
    country: 'Cyprus',
    forms: ['share', 'etf', 'cfd', 'crypto'],
    features: ['fractional', 'shorting', 'margin', 'copyTrading'],
    taxedHere: false,
  },
  xtb: {
    id: 'xtb',
    name: 'XTB',
    shortName: 'XTB',
    monogram: 'X',
    brandColor: '#1B1B1F',
    accountCurrency: 'RON',
    country: 'Romania',
    forms: ['share', 'etf', 'cfd'],
    features: ['fractional', 'shorting', 'margin'],
    taxedHere: true,
  },
};
