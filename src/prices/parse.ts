import { isTradingDay, previousTradingDay } from '../logic/market-calendar.ts';
import type { Listing, Quote, Result, StockFacts } from './types.ts';

/** Reading Yahoo's answers. Pure: no network, no clock. */

const dayMs = 86_400_000;

/** Prices quoted in hundredths of the currency. Left alone, pence would be shown as pounds. */
const minorUnits: Record<string, string> = { GBp: 'GBP', GBX: 'GBP', ZAc: 'ZAR', ILA: 'ILS' };

export const majorCurrency = (code: string) => minorUnits[code] ?? code.toUpperCase();
/** How many of `code` make one of its major currency: 100 for pence. */
export const unitsPerMajor = (code: string) => (code in minorUnits ? 100 : 1);

/** Making one takes far longer than using it */
const formats = new Map<string, Intl.DateTimeFormat>();
function formatOf(timezone: string) {
  const known = formats.get(timezone);
  if (known) return known;
  const made = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  formats.set(timezone, made);
  return made;
}

/** Date and seconds since midnight in the exchange's own timezone. */
export function inZone(seconds: number, timezone: string) {
  const text = formatOf(timezone).format(new Date(seconds * 1000));
  const [month, day, year, hour, minute, second] = text.match(/\d+/g)!;
  return { date: `${year}-${month}-${day}`, time: (Number(hour) % 24) * 3600 + Number(minute) * 60 + Number(second) };
}

export interface Bar {
  date: string;
  /** Null when Yahoo left the day's close empty */
  close: number | null;
}

export interface Chart {
  /** Pence and cents are already converted; `currency` is empty for some exchange rates */
  currency: string;
  code: string;
  name: string;
  exchange: string;
  timezone: string;
  type: Listing['type'];
  price: number | null;
  /** Seconds since 1970 */
  priceTime: number | null;
  low52w: number | null;
  high52w: number | null;
  /** The current or latest session */
  session: { start: number; end: number } | null;
  bars: Bar[];
  dividends: { date: string; amount: number }[];
  splits: { date: string; ratio: number }[];
}

const types: Record<string, Listing['type']> = { EQUITY: 'stock', ETF: 'etf', CRYPTOCURRENCY: 'crypto', INDEX: 'index' };
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

export function readChart(body: any): Result<Chart> {
  if (body?.chart?.error?.code === 'Not Found') return { ok: false, problem: 'notFound' };
  const result = body?.chart?.result?.[0];
  const meta = result?.meta;
  const timezone = meta?.exchangeTimezoneName;
  if (!meta || typeof timezone !== 'string' || typeof meta.symbol !== 'string') return { ok: false, problem: 'unreadable' };
  try {
    const raw = String(meta.currency ?? '');
    const units = unitsPerMajor(raw);
    const money = (x: unknown) => {
      const n = num(x);
      return n === null ? null : n / units;
    };
    const times: number[] = result.timestamp ?? [];
    const closes: unknown[] = result.indicators?.quote?.[0]?.close ?? [];
    const byDate = new Map<string, number | null>();
    times.forEach((t, i) => {
      const date = inZone(t, timezone).date;
      // The same day can appear twice; an empty one never hides a close
      byDate.set(date, money(closes[i]) ?? byDate.get(date) ?? null);
    });
    const events = (key: string) => Object.values<any>(result.events?.[key] ?? {}).sort((a, b) => a.date - b.date);
    const session = meta.currentTradingPeriod?.regular;
    return {
      ok: true,
      value: {
        currency: raw ? majorCurrency(raw) : '',
        code: meta.symbol,
        name: meta.longName ?? meta.shortName ?? meta.symbol,
        exchange: meta.fullExchangeName ?? meta.exchangeName ?? '',
        timezone,
        type: types[meta.instrumentType] ?? 'other',
        price: money(meta.regularMarketPrice),
        priceTime: num(meta.regularMarketTime),
        low52w: money(meta.fiftyTwoWeekLow),
        high52w: money(meta.fiftyTwoWeekHigh),
        session: num(session?.start) !== null && num(session?.end) !== null ? { start: session.start, end: session.end } : null,
        bars: [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => (a.date < b.date ? -1 : 1)),
        dividends: events('dividends').map((d) => ({ date: inZone(d.date, timezone).date, amount: money(d.amount) ?? 0 })),
        splits: events('splits')
          .filter((s) => s.numerator > 0 && s.denominator > 0)
          .map((s) => ({ date: inZone(s.date, timezone).date, ratio: s.numerator / s.denominator })),
      },
    };
  } catch {
    return { ok: false, problem: 'unreadable' };
  }
}

const listing = (c: Chart): Listing => ({
  code: c.code,
  name: c.name,
  exchange: c.exchange,
  timezone: c.timezone,
  currency: c.currency || null,
  type: c.type,
});

/** The close of the session before the one the price belongs to, found by date. Never an older day. */
function previousClose(c: Chart): number | null {
  if (c.priceTime === null) return null;
  const today = inZone(c.priceTime, c.timezone).date;
  return c.bars.filter((b) => b.date < today).at(-1)?.close ?? null;
}

const closesOf = (c: Chart) => c.bars.flatMap((b) => (b.close !== null && b.close > 0 ? [{ date: b.date, close: b.close }] : []));

export function quoteOf(c: Chart): Result<Quote> {
  if (c.price === null || c.priceTime === null || !c.currency) return { ok: false, problem: 'unreadable' };
  return {
    ok: true,
    value: { price: c.price, at: new Date(c.priceTime * 1000).toISOString(), previousClose: previousClose(c), listing: listing(c), splits: c.splits, closes: closesOf(c) },
  };
}

export interface Close {
  date: string;
  close: number;
}

/**
 * `byHand`: the close isn't known, but two later sessions have prices. It is the last close before
 * the day, which the owner may choose to settle at.
 */
export type CloseAnswer = Result<Close> | { ok: false; problem: 'notYet'; byHand: Close };

/** A close of 0 is a hole in the data, not a price */
const closed = (b: Bar | undefined): b is Bar & Close => !!b?.close && b.close > 0;

/**
 * The close of `date`, or of the session before it when the exchange's calendar says it was shut.
 * A day that hasn't finished, or whose close Yahoo hasn't filled in, is "not yet": a missing price
 * is not proof of a shut market.
 */
export function closeFrom(c: Chart, date: string, now: number): CloseAnswer {
  const notYet = { ok: false, problem: 'notYet' } as const;
  const today = inZone(now / 1000, c.timezone).date;
  if (date > today) return notYet;

  const shut = c.timezone === 'America/New_York' && !isTradingDay(date);
  const day = shut ? previousTradingDay(date) : date;
  const bar = c.bars.find((b) => b.date === day);
  const priceAt = c.priceTime === null ? null : inZone(c.priceTime, c.timezone);
  const end = c.session ? inZone(c.session.end, c.timezone) : null;
  // Without that day's own session times, the usual 16:00
  const ends = end && end.date === day ? end.time : 16 * 3600;
  const atClose = priceAt?.date === day && priceAt.time >= ends;

  // The day's bar is only the price so far until the answer's own market time reaches the close
  const final = priceAt === null ? day < today : priceAt.date > day || atClose;
  if (closed(bar) && final) return { ok: true, value: { date: day, close: bar.close } };
  // No close in the bar, or no bar: a market price from that day, at or after its close, is the close
  if (!closed(bar) && atClose && c.price) return { ok: true, value: { date: day, close: c.price } };

  const later = c.bars.filter((b) => b.date > date && closed(b)).length;
  const before = c.bars.filter((b) => b.date < date).filter(closed).at(-1);
  return later >= 2 && before ? { ...notYet, byHand: { date: before.date, close: before.close } } : notYet;
}

/* ---------- Facts ---------- */

const mean = (values: number[]) => values.reduce((s, v) => s + v, 0) / values.length;

function volatility(closes: number[]): number | null {
  const moves = closes.slice(1).map((c, i) => Math.log(c / closes[i]));
  if (moves.length < 10) return null;
  const average = mean(moves);
  const variance = moves.reduce((s, m) => s + (m - average) ** 2, 0) / (moves.length - 1);
  return Math.sqrt(variance * 252);
}

function biggestDay(points: StockFacts['points']): StockFacts['biggestDay'] {
  let best: StockFacts['biggestDay'] = null;
  for (let i = 1; i < points.length; i++) {
    const move = points[i].close / points[i - 1].close - 1;
    if (!best || Math.abs(move) > Math.abs(best.move)) best = { date: points[i].date, move };
  }
  return best;
}

const toDay = (date: string) => Date.parse(`${date}T00:00:00Z`) / dayMs;
const fromDay = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);

/** The days between two payments that is most usual */
function usualGap(dates: string[]) {
  const gaps = dates.slice(1).map((d, i) => toDay(d) - toDay(dates[i])).sort((a, b) => a - b);
  return gaps[Math.floor(gaps.length / 2)];
}

/**
 * The payments of one year. One about a year after another takes its place, one for one and the nearest
 * in size first: its day can have moved by weeks, but never so far that it could be the next one, and
 * its amount can have been cut or raised. One of a quite different size is a one-off and replaces nothing.
 */
function oneYear(payments: Chart['dividends'], today: string) {
  const inYear = payments.filter((d) => d.amount > 0 && toDay(d.date) >= toDay(today) - 366);
  const dates = [...new Set(inYear.map((d) => d.date))];
  const moves = dates.length < 2 ? 0 : Math.min(45, usualGap(dates) / 2);
  const pairs = inYear
    .flatMap((old) => inYear.filter((d) => toDay(d.date) - toDay(old.date) >= 365 - moves).map((later) => ({ old, later, apart: Math.abs(Math.log(later.amount / old.amount)) })))
    .filter((p) => p.apart < Math.log(4.01))
    .sort((x, y) => x.apart - y.apart);
  const done = new Set<object>();
  const replaced = new Set<object>();
  for (const { old, later } of pairs) {
    if (done.has(later) || replaced.has(old)) continue;
    done.add(later);
    replaced.add(old);
  }
  return inYear.filter((d) => !replaced.has(d));
}

function nextDividend(dates: string[], today: string): string | null {
  if (dates.length < 2) return null;
  const gap = usualGap(dates);
  let guess = toDay(dates[dates.length - 1]);
  if (gap < 20 || toDay(today) - guess > 2 * gap) return null;
  while (guess < toDay(today)) guess += gap;
  return fromDay(guess);
}

export function factsOf(c: Chart, now: number): Result<StockFacts> {
  const quote = quoteOf(c);
  if (!quote.ok) return quote;
  const points = closesOf(c);
  const { closes: _month, ...latest } = quote.value;
  const closes = points.map((p) => p.close);
  const today = inZone(now / 1000, c.timezone).date;
  const paid = oneYear(c.dividends, today);
  const average = (n: number) => (closes.length >= n ? mean(closes.slice(-n)) : null);
  return {
    ok: true,
    value: {
      ...latest,
      low52w: c.low52w,
      high52w: c.high52w,
      average50d: average(50),
      average200d: average(200),
      volatility30d: volatility(closes.slice(-31)),
      volatility1y: volatility(closes),
      biggestDay: biggestDay(points.slice(-31)),
      dividendLast: c.dividends.at(-1) ?? null,
      dividendYear: paid.length ? paid.reduce((s, d) => s + d.amount, 0) : null,
      dividendNextGuess: nextDividend(c.dividends.map((d) => d.date), today),
      splits: c.splits,
      points,
    },
  };
}

export function readSearch(body: any): Result<Listing[]> {
  if (!Array.isArray(body?.quotes)) return { ok: false, problem: 'unreadable' };
  return {
    ok: true,
    value: body.quotes
      .filter((q: any) => typeof q?.symbol === 'string')
      .map((q: any): Listing => ({
        code: q.symbol,
        name: q.longname ?? q.shortname ?? q.symbol,
        exchange: q.exchDisp ?? q.exchange ?? '',
        timezone: null,
        currency: null,
        type: types[q.quoteType] ?? 'other',
        ...(q.quoteType === 'EQUITY' && typeof q.sector === 'string' && q.sector.trim() && { sector: q.sector.trim() }),
        ...(q.quoteType === 'EQUITY' && typeof q.industry === 'string' && q.industry.trim() && { industry: q.industry.trim() }),
      })),
  };
}
