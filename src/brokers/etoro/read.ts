import { isoMoment } from '../../book/moment.ts';
import type { BookHolding, BookTrade, Lot } from '../../book/types.ts';
import { yahooFromEtoro } from '../yahooCodes.ts';

/** eToro's answers into the book's types. Pure. Throws `Incomplete` when something needed is missing. */
export class Incomplete extends Error {}
const incomplete = (): never => {
  throw new Incomplete();
};

type Row = Record<string, unknown>;
const isRow = (x: unknown): x is Row => typeof x === 'object' && x !== null && !Array.isArray(x);
const row = (x: unknown): Row => (isRow(x) ? x : incomplete());
const maybeNumber = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const number = (x: unknown) => maybeNumber(x) ?? incomplete();
const word = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null);
/** The day of a date or time. Null when it is neither. */
const dayOf = (x: unknown) => isoMoment(word(x) ?? '')?.slice(0, 10) ?? null;

/** The answer is the list itself, or an object that holds it. */
export function list(body: unknown): Row[] {
  const found = Array.isArray(body) ? body : isRow(body) ? Object.values(body).find(Array.isArray) : null;
  return found ? (found as unknown[]).map(row) : incomplete();
}

export interface Position {
  positionId: number;
  instrumentId: number;
  openedOn: string | null;
  openedAt: string | null;
  openRate: number;
  openConversion: number | null;
  units: number;
  /** Dollars put in */
  amount: number;
  isBuy: boolean;
  real: boolean;
  closeRate: number | null;
  closeConversion: number | null;
}

function position(value: unknown): Position {
  const p = row(value);
  const now = isRow(p.unrealizedPnL) ? p.unrealizedPnL : {};
  if (typeof p.isBuy !== 'boolean') incomplete();
  return {
    positionId: number(p.positionID),
    instrumentId: number(p.instrumentID),
    openedOn: dayOf(p.openDateTime),
    openedAt: word(p.openDateTime) ? isoMoment(word(p.openDateTime)!) : null,
    openRate: number(p.openRate),
    openConversion: maybeNumber(p.openConversionRate),
    units: Math.abs(number(p.units)),
    amount: number(p.amount),
    isBuy: p.isBuy as boolean,
    real: number(p.settlementTypeID) === 1,
    closeRate: maybeNumber(now.closeRate),
    closeConversion: maybeNumber(now.closeConversionRate),
  };
}

export function readPortfolio(body: unknown): { positions: Position[]; cash: number } {
  const outer = row(body);
  const p = isRow(outer.clientPortfolio) ? outer.clientPortfolio : outer;
  if (p.accountCurrencyId !== undefined && p.accountCurrencyId !== 1) incomplete();
  // Waiting orders haven't taken their money yet, so all of the credit is still the owner's
  let cash = number(p.credit ?? p.credits);
  if (!Array.isArray(p.positions) || !Array.isArray(p.mirrors)) incomplete();
  const positions = (p.positions as unknown[]).map(position);
  for (const value of p.mirrors as unknown[]) {
    const mirror = row(value);
    if (!Array.isArray(mirror.positions)) incomplete();
    cash += number(mirror.availableAmount);
    positions.push(...(mirror.positions as unknown[]).map(position));
  }
  return { positions, cash };
}

export interface Instrument {
  symbol: string;
  name: string;
  exchange: string;
  type: string;
}

export function readInstruments(display: unknown[], exchanges: unknown, types: unknown): Map<number, Instrument> {
  const names = (body: unknown, id: string, text: string) => new Map(list(body).map((x) => [x[id], word(x[text]) ?? '']));
  const exchange = names(exchanges, 'exchangeID', 'exchangeDescription');
  const type = names(types, 'instrumentTypeID', 'instrumentTypeDescription');
  return new Map(
    display.flatMap(list).map((x) => {
      const symbol = word(x.symbolFull) ?? '';
      return [
        number(x.instrumentID),
        {
          symbol,
          name: word(x.instrumentDisplayName) ?? (symbol || 'Unknown'),
          exchange: exchange.get(x.exchangeID) ?? '',
          type: type.get(x.instrumentTypeID) ?? '',
        },
      ];
    }),
  );
}

/** Instrument number to currency, from whatever shape the breakdown has. */
export function readCurrencies(body: unknown, found = new Map<number, string>()): Map<number, string> {
  if (Array.isArray(body)) for (const item of body) readCurrencies(item, found);
  else if (isRow(body)) {
    const id = maybeNumber(body.instrumentId ?? body.instrumentID);
    const currency = word(body.assetCurrency);
    if (id !== null && currency && /^[A-Za-z]{3}$/.test(currency)) found.set(id, currency);
    for (const value of Object.values(body)) readCurrencies(value, found);
  }
  return found;
}

const usExchange = (instrument: Instrument | undefined) => !!instrument && (/nasdaq|nyse/i.test(instrument.exchange) || /crypto/i.test(instrument.type));

function currencyOf(id: number, currencies: Map<number, string>, instrument: Instrument | undefined) {
  const given = currencies.get(id);
  if (given === 'GBX' || given === 'GBp') return { currency: 'GBP', units: 100 };
  if (given) return { currency: given.toUpperCase(), units: 1 };
  return { currency: usExchange(instrument) ? 'USD' : null, units: 1 };
}

const holdingId = (p: Position) => `etoro:${p.instrumentId}${p.real ? '' : ':cfd'}${p.isBuy ? '' : ':short'}`;

export function readHoldings(positions: Position[], instruments: Map<number, Instrument>, currencies: Map<number, string>, at: string): BookHolding[] {
  const groups = new Map<string, Position[]>();
  for (const p of positions) groups.set(holdingId(p), [...(groups.get(holdingId(p)) ?? []), p]);

  return [...groups].map(([id, group]) => {
    const first = group[0];
    // A holding eToro doesn't describe can't be named, priced or told apart from a CFD on a commodity
    const instrument = instruments.get(first.instrumentId) ?? incomplete();
    const type = instrument.type || incomplete();
    const crypto = /crypto/i.test(type);
    let { currency, units } = currencyOf(first.instrumentId, currencies, instrument);
    const conversion = first.closeConversion ?? first.openConversion;
    // A pound is worth more than a dollar: a rate of about 0.01 means the prices are in pence
    if (currency === 'GBP' && conversion !== null && conversion < 0.1) units = 100;
    const sign = first.isBuy ? 1 : -1;

    // Without the currency, everything is kept in dollars with eToro's own rates
    const native = currency !== null && (currency === 'USD' || group.every((p) => p.closeConversion ?? p.openConversion));
    const opening = (p: Position) => (native ? p.openRate / units : p.openRate * (p.openConversion ?? incomplete()));
    const priceNow = first.closeRate === null ? null : native ? first.closeRate / units : first.closeConversion === null ? null : first.closeRate * first.closeConversion;

    const lots: Lot[] = group.map((p) => ({ boughtOn: p.openedOn, ...(p.openedAt && p.openedAt.length > 10 && { boughtAt: p.openedAt }), qty: sign * p.units, price: opening(p) }));
    // Money put in is in dollars: turned back into the instrument's currency at the rate used to show it
    const dollars = (p: Position) => (!native || currency === 'USD' ? p.amount : (p.amount / (p.closeConversion ?? p.openConversion ?? incomplete())) / units);
    const cfd = !first.real;
    const stock = !crypto && !/etf|commodit|currenc|indic|forex/i.test(type);

    return {
      id,
      broker: 'etoro',
      code: native ? yahooFromEtoro(instrument.symbol, instrument.exchange, currency, crypto) : null,
      isin: null,
      name: instrument.name,
      // A borrowed or sold position in something that isn't a share still counts as money in plus profit
      form: cfd ? (/commodit|currenc|forex/i.test(type) ? 'other' : 'cfd') : crypto ? 'crypto' : /etf/i.test(type) ? 'etf' : stock ? 'share' : 'other',
      qty: sign * group.reduce((s, p) => s + p.units, 0),
      currency: native ? currency! : 'USD',
      lots,
      moneyIn: cfd ? group.reduce((s, p) => s + dollars(p), 0) : null,
      option: null,
      stated: priceNow === null ? null : { price: priceNow, on: at },
    };
  });
}

/** eToro doesn't mark closed CFDs. Borrowed, sold-first, and anything that can't be owned there was one. */
function closedForm(type: string, isBuy: boolean, leverage: number | null): BookTrade['form'] {
  if (!isBuy || (leverage ?? 1) > 1 || (!/crypto/i.test(type) && /commodit|currenc|indic|forex/i.test(type))) return 'cfd';
  if (!type || leverage === null) return null;
  return /crypto/i.test(type) ? 'crypto' : /etf/i.test(type) ? 'etf' : /stock|share|equit/i.test(type) ? 'share' : null;
}

/** Closed trades. Profit and fees are in account dollars, while prices are in the instrument's currency. */
export function readTrades(rows: Row[], instruments: Map<number, Instrument>, currencies: Map<number, string>): BookTrade[] {
  return rows.map((t) => {
    const instrumentId = number(t.instrumentId);
    const units = Math.abs(number(t.units));
    const open = number(t.openRate);
    const closed = word(t.closeTimestamp) ?? incomplete();
    if (typeof t.isBuy !== 'boolean') incomplete();
    let { currency, units: minor } = currencyOf(instrumentId, currencies, instruments.get(instrumentId));
    const investment = maybeNumber(t.investment);
    const leverage = maybeNumber(t.leverage) ?? 1;
    // Dollars put in match units x price exactly when the price is in dollars
    if (!currency && investment !== null && units && open && Math.abs((investment * leverage) / (units * open) - 1) < 0.005) currency = 'USD';
    const dollars = currency === 'USD';
    const form = closedForm(instruments.get(instrumentId)?.type ?? '', t.isBuy as boolean, maybeNumber(t.leverage));
    const fees = maybeNumber(t.fees);
    return {
      id: `${number(t.positionId)}:${closed}`,
      broker: 'etoro',
      holding: `etoro:${instrumentId}`,
      form,
      at: isoMoment(closed) ?? incomplete(),
      // Closing a purchase is a sale
      qty: t.isBuy ? -units : units,
      price: number(t.closeRate) / minor,
      // A zero CFD fee is the same in any price currency.
      fee: fees !== null && (dollars || (form === 'cfd' && fees === 0)) ? Math.abs(fees) : null,
      currency: currency ?? 'XXX',
      realized: dollars ? maybeNumber(t.netProfit) : null,
      country: null,
      name: instruments.get(instrumentId)?.name,
    };
  });
}
