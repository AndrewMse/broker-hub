import type {
  BrokerAccount,
  CalendarEvent,
  CountryRule,
  Currency,
  DividendProjection,
  Exposure,
  InstrumentDetail,
  MarketRow,
  OptionsBook,
  Portfolio,
  PremiumIncome,
  Range,
  Series,
  TaxYear,
  TradePreview,
  TradePreviewRequest,
  WheelCycle,
} from './types.ts';
import type { RealIncome } from '../income/income.ts';
import type { RealWheels } from '../income/wheel.ts';

/** Everything screens can ask for. The sample side answers all of it, the real side what it can. */
export interface Api {
  portfolio(currency: Currency): Promise<Portfolio>;
  markets(): Promise<MarketRow[]>;
  instrument(id: string, currency: Currency): Promise<InstrumentDetail>;
  brokers(currency: Currency): Promise<BrokerAccount[]>;
  history(key: string, range: Range, currency: Currency): Promise<Series>;
  previewTrade(request: TradePreviewRequest): Promise<TradePreview>;
  exposure(currency: Currency): Promise<Exposure>;
  options(currency: Currency): Promise<OptionsBook>;
  premiumIncome(currency: Currency): Promise<PremiumIncome | RealIncome>;
  calendar(currency: Currency): Promise<CalendarEvent[]>;
  wheels(currency: Currency): Promise<WheelCycle[] | RealWheels>;
  dividendProjection(currency: Currency): Promise<DividendProjection>;
  taxYear(currency: Currency, year: number, rule: CountryRule): Promise<TaxYear>;
}
