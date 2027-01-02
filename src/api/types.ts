/**
 * What screens get from `api/client.ts`: sample data from `src/mock-server`, or the real book from
 * `src/book`. A `null` means "not known": it is shown as unknown, never as 0.
 */

export type BrokerId = 'etoro' | 'ibkr' | 'xtb';
export type Currency = 'USD' | 'EUR' | 'GBP' | 'JPY' | 'RON';
export const displayCurrencies: Currency[] = ['USD', 'EUR', 'GBP', 'RON'];

export type AssetClass = 'index' | 'stock' | 'etf' | 'crypto' | 'forex' | 'commodity' | 'bond';

/** How a broker gives you exposure to an instrument. */
export type Form = 'share' | 'etf' | 'cfd' | 'future' | 'option' | 'crypto' | 'spot' | 'bond' | 'other';

export type Feature = 'fractional' | 'shorting' | 'margin' | 'copyTrading';

export type Range = '1D' | '1W' | '1M' | '6M' | '1Y';
export const ranges: Range[] = ['1D', '1W', '1M', '6M', '1Y'];

export interface Broker {
  id: BrokerId;
  name: string;
  shortName: string;
  monogram: string;
  brandColor: string;
  accountCurrency: Currency;
  /** Where the broker entity you contract with is based; used by the broker-country tax rule */
  country: string;
  forms: Form[];
  features: Feature[];
  /** True: a local broker, which withholds Romanian tax itself */
  taxedHere: boolean;
}

export interface Instrument {
  id: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  currency: Currency;
  price: number;
  /** Day change as a fraction, 0.012 = +1.2% */
  change1D: number;
}

/** A stock or other thing you hold. Unlike `Instrument`, its price may not be known. */
export type HeldInstrument = Omit<Instrument, 'currency' | 'price' | 'change1D'> & {
  currency: string;
  price: number | null;
  change1D: number | null;
};

/** Where a broker's figures come from. */
export type DataSource = 'sample' | 'connected' | 'typed';

/** What every broker's figures carry: how old they are and what they leave out. */
export interface BrokerData {
  /** ISO date or time of the data */
  asOf: string;
  source: DataSource;
  /** Holdings left out of the total because something about them isn't known */
  leftOut: number;
}

/** What an option is, without estimates about it. */
export interface OptionTerms {
  right: OptionRight;
  strike: number;
  /** ISO date, YYYY-MM-DD */
  expiry: string;
  multiplier: number;
  currency: string;
}

/** One way a broker lets you trade an instrument. */
export interface Availability {
  brokerId: BrokerId;
  instrumentId: string;
  form: Form;
  /** Ticker of the product actually traded, when it differs (SPY for S&P 500, ES for futures). */
  via?: string;
  unitLabel: string;
  /** Short plain-language cost summary, e.g. "No commission, spread 0.09%" */
  costNote: string;
  previewable: boolean;
}

export interface Holding {
  id: string;
  brokerId: BrokerId;
  form: Form;
  via?: string;
  quantity: number;
  unitLabel: string;
  valueBase: number | null;
  /** Why the value isn't known */
  missing?: 'price' | 'rate' | 'value';
  costBase: number | null;
  option?: OptionTerms;
}

export interface PositionGroup {
  instrument: HeldInstrument;
  holdings: Holding[];
  /** Of the holdings with a known value. Null when none has one. */
  valueBase: number | null;
  /** Total return since purchase, fraction */
  returnPct: number | null;
}

export interface BrokerSlice extends BrokerData {
  broker: Broker;
  valueBase: number | null;
  share: number | null;
}

export interface Portfolio {
  currency: Currency;
  totalBase: number | null;
  cashBase: number | null;
  groups: PositionGroup[];
  /** One line per broker and currency */
  cash: { brokerId: BrokerId; amount: number; currency: string; valueBase: number | null }[];
  byBroker: BrokerSlice[];
  /** Holdings left out of `totalBase` */
  leftOut: number;
  /** Cash lines left out because there is no exchange rate */
  cashLeftOut: number;
}

export interface MarketRow {
  instrument: Instrument;
  availability: Availability[];
}

export interface InstrumentDetail extends MarketRow {
  holdings: Holding[];
  brokers: Broker[];
}

export interface BrokerAccount extends BrokerData {
  broker: Broker;
  currency: Currency;
  value: number | null;
  cash: number | null;
  valueBase: number | null;
  /** Cash balances not counted in `value` because there's no exchange rate */
  cashLeftOut?: number;
  /** Not counted in `valueBase`, which needs other exchange rates than `value` */
  baseLeftOut?: { holdings: number; cash: number };
  holdingsCount: number;
  instrumentsOffered: number | null;
  onlyHere: number | null;
}

export interface Series {
  t: number[];
  v: number[];
  volume: number[];
}

export type Side = 'buy' | 'sell';

export interface TradePreviewRequest {
  instrumentId: string;
  side: Side;
  amount: number;
  currency: Currency;
}

export interface TradeRoute {
  availability: Availability;
  broker: Broker;
  status: 'ok' | 'belowMinimum' | 'notPreviewable' | 'notHeld';
  quantity: number;
  fee: number;
  spreadPct: number;
  /** Total cost (fee + half spread) in the request currency, used for ranking */
  cost: number;
  /** For buy: quantity received. For sell: cash received, in request currency. */
  receive: number;
  cashAvailable: number;
  heldValue: number;
  minimumAmount?: number;
}

export interface TradePreview {
  instrument: Instrument;
  routes: TradeRoute[];
  bestIndex: number;
}

/* ---------- Options ---------- */

export type OptionRight = 'call' | 'put';

/** A holding where everything is known, as in the sample data. */
export type PricedHolding = Holding & { valueBase: number; costBase: number };

/** Position-level Greeks: already multiplied by quantity × contract size, sign included. */
export interface PositionGreeks {
  /** Share-equivalent delta: +100 means the position moves like 100 shares. */
  delta: number;
  /** Change in `delta` for a 1-unit move in the underlying. */
  gamma: number;
  /** Value change per calendar day, base currency. */
  theta: number;
  /** Value change per 1 point of implied volatility, base currency. */
  vega: number;
}

export interface OptionInfo {
  right: OptionRight;
  strike: number;
  /** ISO date, YYYY-MM-DD */
  expiry: string;
  multiplier: number;
  /** Currency of strike, mark and premium (the underlying's) */
  currency: Currency;
  daysToExpiry: number;
  /** Price per share, instrument currency */
  mark: number;
  /** Premium per share at open, instrument currency */
  openPrice: number;
  iv: number;
  /** Risk-neutral probability of finishing in the money */
  probItm: number;
  intrinsic: number;
  greeks: PositionGreeks;
}

export type StrategyKind = 'coveredCall' | 'cashSecuredPut' | 'uncoveredCall' | 'uncoveredPut' | 'long';

export type FlagSeverity = 'info' | 'warn' | 'high';

export interface RiskFlag {
  kind: 'itmNearExpiry' | 'exDividend' | 'earnings' | 'uncovered' | 'underSecured';
  severity: FlagSeverity;
  title: string;
  detail: string;
}

export interface OptionStrategy {
  id: string;
  kind: StrategyKind;
  broker: Broker;
  instrument: Instrument;
  leg: PricedHolding & { option: OptionInfo };
  contracts: number;
  /** Covered calls: shares at the same broker backing this leg. */
  shares?: { covered: number; avgPrice: number };
  /** Cash-secured puts: cash set aside at the broker, base currency. */
  collateral?: { required: number; secured: number };
  /** Premium received at open, base currency */
  premium: number;
  /** Stock price at which the whole strategy breaks even, instrument currency */
  breakeven: number;
  /** Best case at expiry, base currency */
  maxProfit: number;
  /** Stock and option together right now, base currency */
  pnl: number;
  /** Premium as a fraction of the capital tied up, and the same annualized */
  yieldToExpiry: number;
  annualizedYield: number;
  /** How far the stock is from the strike, fraction. Positive = out of the money. */
  cushion: number;
  flags: RiskFlag[];
}

export interface SampleOptionsBook {
  openPositions?: never;
  currency: Currency;
  strategies: OptionStrategy[];
  totals: {
    /** Stock-dollar exposure from all option legs */
    deltaDollars: number;
    theta: number;
    vega: number;
    premiumOpen: number;
    /** Shares and cash tied up backing short options */
    collateral: number;
    openPnl: number;
  };
}

/** Figures in the contract currency, straight from the saved accounts. */
export interface OpenOption {
  id: string;
  broker: BrokerId;
  name: string;
  code: string | null;
  currency: string;
  right: OptionRight | null;
  strike: number | null;
  expiry: string | null;
  daysToExpiry: number | null;
  quantity: number;
  mark: number | null;
  markOn: string | null;
  result: number | null;
  cover: { by: 'shares' | 'cash'; covered: number; required: number } | null;
}

export interface RealOptionsBook {
  currency: Currency;
  // Sums over the strategy estimates. The set of estimated strategies is empty in real mode.
  strategies: [];
  totals: SampleOptionsBook['totals'];
  openPositions: OpenOption[];
}

export type OptionsBook = SampleOptionsBook | RealOptionsBook;

/* ---------- Exposure ---------- */

export interface StockExposure {
  instrument: HeldInstrument;
  /** "Unknown" when it isn't known */
  sector: string;
  country: string;
  beta: number | null;
  /** Delta-adjusted value in base currency, split by how the exposure is held */
  shares: number;
  cfd: number;
  /** Null when there is an option on this stock whose effect can't be estimated */
  options: number | null;
  funds: number;
  /** Null when a part of it can't be estimated */
  total: number | null;
  /** Share of net liquidation value */
  share: number | null;
  /** Before options: shares + CFDs + funds */
  gross: number;
  viaFunds: { symbol: string; value: number }[];
}

export interface ExposureBucket {
  label: string;
  value: number;
  share: number;
}

export interface ConcentrationAlert {
  label: string;
  share: number;
  limit: number;
  /** portfolio: share of net liquidation value. stocks: share of stock exposure (sectors). */
  basis: 'portfolio' | 'stocks';
}

export interface Exposure {
  currency: Currency;
  /** Null when something is missing from it */
  netLiquidation: number | null;
  /** All equity exposure, delta-adjusted */
  equity: number | null;
  /** Equity exposure expressed as S&P 500 dollars */
  betaWeighted: number | null;
  /** Value change if the S&P 500 falls 1% */
  spxDown1: number | null;
  stocks: StockExposure[];
  /** Fund holdings outside the named stocks */
  otherEquity: number;
  nonEquity: number;
  /** Breakdown shares are of `equity`, not of the portfolio */
  bySector: ExposureBucket[];
  byCountry: ExposureBucket[];
  byCurrency: ExposureBucket[];
  alerts: ConcentrationAlert[];
  limits: { stock: number; sector: number };
  /** Holdings not counted anywhere above */
  leftOut: number;
  brokers: (BrokerData & { brokerId: BrokerId })[];
}

/* ---------- Calendar ---------- */

export type EventKind = 'earnings' | 'exDividend' | 'expiry';

export interface CalendarEvent {
  id: string;
  instrument: Pick<HeldInstrument, 'id' | 'symbol' | 'name'> & { currency: string | null };
  estimated?: boolean;
  option?: { broker: BrokerId; right: OptionRight; strike: number; quantity: number };
  kind: EventKind;
  date: string;
  daysAway: number;
  timing?: 'Before open' | 'After close';
  /** Dividend per share, instrument currency */
  amount?: number;
  held: boolean;
  /** For ex-dividend dates: shares you hold that qualify, and what they pay after withholding (base currency) */
  yourShares?: number;
  yourNet?: number;
  /** Short options on this stock that are still open on the event date */
  affects: { strategyId: string; label: string; note: string; severity: FlagSeverity }[];
}

/* ---------- Premium income ---------- */

export interface PremiumTrade {
  id: string;
  date: string;
  broker: Broker;
  instrument: Instrument;
  country: string;
  right: OptionRight;
  strike: number;
  expiry: string;
  contracts: number;
  side: 'sell' | 'buy';
  /** Net cash, base currency: positive received, negative paid (commission included) */
  net: number;
  outcome: 'open' | 'expired' | 'closed' | 'assigned';
}

export interface PremiumMonth {
  month: string;
  calls: number;
  puts: number;
}

export interface PremiumByStock {
  instrument: Instrument;
  net: number;
  trades: number;
  shares: number;
  avgPrice: number;
  /** Average price minus net premium per share, instrument currency */
  adjustedPrice: number;
}

export interface PremiumIncome {
  currency: Currency;
  thisMonth: number;
  ytd: number;
  last12m: number;
  avgMonth: number;
  /** Last 12 months of premium over the capital currently tied up by short options */
  yieldOnCapital: number;
  months: PremiumMonth[];
  byStock: PremiumByStock[];
  trades: PremiumTrade[];
}

/* ---------- Dividends ---------- */

export interface DividendPayment {
  id: string;
  broker: Broker;
  instrument: Instrument;
  exDate: string;
  payDate: string;
  shares: number;
  /** Instrument currency */
  perShare: number;
  country: string;
  /** Base currency */
  gross: number;
  withheld: number;
  net: number;
}

export interface DividendProjection {
  currency: Currency;
  gross: number;
  withheld: number;
  net: number;
  byStock: {
    instrument: Instrument;
    shares: number;
    frequency: 'quarterly' | 'semiannual' | 'annual';
    /** Instrument currency, per share, next 12 months */
    perShareAnnual: number;
    withholdingRate: number;
    gross: number;
    net: number;
    nextExDate?: string;
    /** Broker positions that pay it */
    brokerIds: BrokerId[];
  }[];
  /** Positions that don't pay: CFDs, accumulating funds */
  excluded: { instrument: Instrument; reason: string }[];
}

/* ---------- Wheel ---------- */

export type WheelStepKind =
  | 'putSold'
  | 'putExpired'
  | 'putClosed'
  | 'assigned'
  | 'sharesBought'
  | 'callSold'
  | 'callExpired'
  | 'callClosed'
  | 'calledAway'
  | 'dividend';

export interface WheelStep {
  id: string;
  date: string;
  kind: WheelStepKind;
  label: string;
  detail?: string;
  /** Cash effect in base currency, signed. Undefined for events with no cash. */
  amount?: number;
}

export type WheelPhase = 'puts' | 'shares' | 'completed';

export interface WheelCycle {
  id: string;
  instrument: Instrument;
  broker: Broker;
  startedBy: 'put' | 'shares';
  phase: WheelPhase;
  started: string;
  ended?: string;
  days: number;
  steps: WheelStep[];
  /** Capital at risk: strike × shares while selling puts, share cost while holding */
  capital: number;
  premium: number;
  /** Realized when called away, otherwise the current unrealized gain on the shares */
  capitalGain: number;
  dividends: number;
  total: number;
  /** Put-started cycles: total return on capital. Shares-started: premium and dividends only, since the share gain predates the cycle. */
  annualized: number;
  /** While holding shares */
  shares?: { quantity: number; costPerShare: number; adjustedCostPerShare: number; openCall?: { strike: number; expiry: string } };
  /** While selling puts */
  openPut?: { strike: number; expiry: string };
}

/* ---------- Tax ---------- */

export type CountryRule = 'issuer' | 'broker';

export interface StockTrade {
  id: string;
  broker: Broker;
  instrument: Instrument;
  form: Form;
  quantity: number;
  openDate: string;
  openPrice: number;
  closeDate: string;
  closePrice: number;
  /** Base currency, commissions on both legs */
  fees: number;
  /** Premium folded in from an assigned option, base currency */
  premiumAdjustment: number;
  /** Net gain after fees and adjustments, base currency */
  gain: number;
  country: string;
  openedByAssignment: boolean;
  closedByAssignment: boolean;
}

export interface TaxCountry {
  country: string;
  /** Sum of positive results (stock lots + expired/closed option premium) */
  gains: number;
  losses: number;
  net: number;
  /** Losses from earlier years still available */
  carriedIn: number;
  taxable: number;
  tax: number;
  /** Losses to carry into next year */
  carriedOut: number;
  /** Of which, option premium */
  premium: number;
  trades: number;
  dividends: { gross: number; withheld: number; tax: number; credit: number; due: number };
}

export interface CassTier {
  multiple: number;
  /** Base currency */
  threshold: number;
  contribution: number;
}

export interface TaxYear {
  year: number;
  currency: Currency;
  rule: CountryRule;
  complete: boolean;
  countries: TaxCountry[];
  totals: { net: number; taxable: number; tax: number; dividendsGross: number; dividendTaxDue: number; carriedOut: number };
  cass: {
    /** Capital gains net + dividends gross + premium: what counts toward the thresholds */
    income: number;
    minimumWage: number;
    tiers: CassTier[];
    /** Index into tiers of the tier reached, or -1 */
    reached: number;
  };
  rates: { capitalGains: number; dividends: number; cass: number };
  trades: StockTrade[];
  optionTrades: PremiumTrade[];
  dividends: DividendPayment[];
  notes: string[];
}
