import { book, setChangeListener, standInAnswers } from '@/book/current';
import { realAnswers } from '@/book/answers';
import { getDividendProjection } from '@/mock-server/dividends';
import { getExposure } from '@/mock-server/exposure';
import { getCalendar, getOptionsBook, getPremiumIncome } from '@/mock-server/options';
import * as server from '@/mock-server/server';
import { getTaxYear } from '@/mock-server/tax';
import { getWheels } from '@/mock-server/wheel';
import type { Api } from './contract';
import { createDataSwitch, routeApi } from './switch';

const sample: Api = {
  portfolio: server.getPortfolio,
  markets: server.getMarkets,
  instrument: server.getInstrument,
  brokers: server.getBrokerAccounts,
  history: server.getHistory,
  previewTrade: server.previewTrade,
  exposure: getExposure,
  options: getOptionsBook,
  premiumIncome: getPremiumIncome,
  calendar: getCalendar,
  wheels: getWheels,
  dividendProjection: getDividendProjection,
  taxYear: getTaxYear,
};

/** Sample or real: decided here and nowhere else, by whether any account is saved. */
export const dataSwitch = createDataSwitch(async () => (await book.accounts()).length > 0);
setChangeListener(() => dataSwitch.changed());

/** The only thing screens ask for figures. */
export const api: Api = routeApi(dataSwitch, sample, () => ({ ...standInAnswers(), ...realAnswers(book) }));
