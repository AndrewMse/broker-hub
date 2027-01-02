import type {
  BrokerId,
  CarriedLoss,
  CountryRule,
  DividendPair,
  RealTaxCass,
  RealTaxCountry,
  RealTaxDividends,
  RealTaxFigures,
  RealTaxResult,
  TaxCertainty,
  TaxGap,
  TaxInputs,
  TaxLeftOut,
} from '../api/types.ts';
import { fromFile, type Answer, type UnclearCancel, type Unsure } from '../book/cancelled.ts';
import type { BookAccount, BookDividend } from '../book/types.ts';
import { isDoubtful } from '../book/payments.ts';
import { coveredSpans, joinedSpans, shift, trading } from './covered.ts';
import { lastBusinessDay, lastSellDay } from './dates.ts';
import { delivered, type Premium } from './premiums.ts';
import { round2, wholeLei } from './round.ts';
import { cassSteps, lossYears, rulesFor, treatyRates, type YearRules } from './rules.ts';
import { brokerCountry, countryOf, kindOf, tradesToCheck, workedOut, type Result, type TaxTrade } from './trades.ts';

/** One year's figures in lei from the saved book. Pure: rates and today's date are passed in. */

export interface YearData {
  year: number;
  rule: CountryRule;
  accounts: BookAccount[];
  trades: TaxTrade[];
  dividends: BookDividend[];
  inputs: TaxInputs;
  /** Lei for one unit, the average over that year. Null when not to be had. Typed rates win over it. */
  rate: (currency: string, year: number) => number | null;
  /** The day it is in Romania */
  today: string;
  /** Sales that haven't happened, for "what if I close this": in lei already */
  extra?: { country: string; lei: number; /** The most it can be, when that isn't the same */ most?: number }[];
}

export function leiRate(data: Pick<YearData, 'inputs' | 'rate'>, currency: string, year: number) {
  if (currency === 'RON') return 1;
  return data.inputs.rates.find((r) => r.year === year && r.currency === currency)?.rate ?? data.rate(currency, year);
}

const emptyDividends = (): RealTaxDividends => ({ gross: 0, withheld: 0, tax: 0, credit: 0, due: 0, treatyRate: null });
const emptyCountry = (country: string): RealTaxCountry => ({
  country, gains: 0, losses: 0, net: 0, options: 0, sales: 0, unknown: 0,
  carriedUsed: 0, taxable: 0, tax: 0, newLoss: 0, lossLeft: 0, dividends: emptyDividends(), carryUnknown: false,
  gainsPartial: false, dividendsPartial: false, leftOut: false,
});

const leiOf = (r: Result, data: YearData, year: number) => {
  const rate = r.amount === null ? null : leiRate(data, r.currency, year);
  return rate === null ? null : round2(r.amount! * rate);
};

/** Gains and losses of a country. One way of adding up, so that a year's own page and the years after it agree. */
function put(into: { gains: number; losses: number }, lei: number) {
  if (lei > 0) into.gains = round2(into.gains + lei);
  else into.losses = round2(into.losses - lei);
}

/** On the broker's figure, it can be another on the average price */
const isUnsure = (r: Result) => !!r.why || (r.feeUnknown && r.amount !== null);

interface Range {
  least: number;
  most: number;
}
/** The most a result on the broker's figure can be, in its own currency: nothing costs less than nothing */
function mostOf(r: Result, data: YearData) {
  const own = data.trades.filter((t) => t.broker === r.broker && t.holding === r.holding);
  const got = (t: TaxTrade) => -t.qty * t.price - (t.fee ?? 0);
  // Not by the day alone: the trade's own day can be another one at the exchange
  const from = own.filter((t) => t.realized === r.amount && Math.abs(Date.parse(t.at.slice(0, 10)) - Date.parse(r.on)) <= 86_400_000);
  const most = from.map((t) => {
    if (t.qty < 0) return got(t);
    // Bought back: it was sold short for no more than everything sold, if all of that is here
    return r.why === 'history' ? Infinity : own.filter((o) => o.qty < 0).reduce((s, o) => s + got(o), 0) + got(t);
  });
  return most.length ? Math.max(...most) + callMoney(r, data) : Infinity;
}

/**
 * The most that sold calls can have added to this result by ending in a sale of the shares. Infinity when
 * what one was sold for isn't here.
 */
function callMoney(r: Result, data: YearData) {
  const near = (t: TaxTrade) => Math.abs(Date.parse(t.at.slice(0, 10)) - Date.parse(r.on)) <= 86_400_000;
  const mine = data.trades.filter((t) => t.broker === r.broker);
  const sales = mine.filter((t) => t.holding === r.holding && t.qty < 0);
  const sold = sales.some((t) => t.realized === r.amount && near(t));
  const isOption = (t: TaxTrade) => t.form === 'option' || !!t.option;
  // What was bought back can rest on any sale before
  const ended = mine.filter(
    (t) =>
      isOption(t) && t.qty > 0 && t.option?.kind !== 'put' && (!t.option?.underlying || t.option.underlying === r.holding) &&
      (delivered(t) || (!t.how && t.price === 0 && t.realized === 0)) && (!sold || near(t)),
  );
  if (!ended.length) return sales.some((t) => t.how === 'assigned' && (!sold || near(t))) && !mine.some((t) => isOption(t) && delivered(t) && near(t)) ? Infinity : 0;
  let money = 0;
  for (const id of new Set(ended.map((t) => t.holding))) {
    const opened = mine.filter((t) => t.holding === id && t.qty < 0);
    if (opened.reduce((s, t) => s - t.qty, 0) < ended.filter((t) => t.holding === id).reduce((s, t) => s + t.qty, 0) - 1e-6) return Infinity;
    money += opened.reduce((s, t) => s - t.qty * t.price * (t.option?.multiplier ?? 100), 0);
  }
  return money;
}

/** What a result can be at the least and the most, in lei */
function rangeOf(r: Result, data: YearData, year: number): Range {
  const lei = leiOf(r, data, year) ?? 0;
  if (!isUnsure(r)) return { least: lei, most: lei };
  // One of the two ways of counting, though not known which
  if (r.other !== undefined) {
    const other = round2(r.other * leiRate(data, r.currency, year)!);
    return { least: Math.min(lei, other), most: Math.max(lei, other) };
  }
  const most = r.why ? round2(mostOf(r, data) * leiRate(data, r.currency, year)!) : lei;
  return { least: -Infinity, most: Math.max(lei, most) };
}

/** Net gain of one country in a year, for working out how much of an old loss it used up */
function netOf(results: Result[], data: YearData, year: number, country: string) {
  const own = results.filter((r) => r.countYear === year && r.country === country && r.kind !== 'crypto' && leiOf(r, data, year) !== null);
  const total = { gains: 0, losses: 0 };
  const range = { least: 0, most: 0 };
  for (const r of own) {
    put(total, leiOf(r, data, year)!);
    const { least, most } = rangeOf(r, data, year);
    // Of no known kind, it may be crypto and not count here at all
    range.least += r.kind === null ? Math.min(0, least) : least;
    range.most += r.kind === null ? Math.max(0, most) : most;
  }
  return { net: round2(total.gains - total.losses), ...range };
}

/**
 * The least and the most the year's gains can add to the income CASS counts. They differ when a result is
 * the broker's own, a fee isn't known, or something's country or kind isn't, as it may then be set
 * against other losses, or not.
 */
function gainsRange(results: Result[], data: YearData, taxable: { gains: number; crypto: number }): Range {
  const known = results.filter((r) => leiOf(r, data, data.year) !== null);
  const sets = new Map<string, Range>();
  const into = (country: string, { least, most }: Range) => {
    const set = sets.get(country) ?? { least: 0, most: 0 };
    sets.set(country, { least: set.least + least, most: set.most + most });
  };
  let apart = 0;
  let loose = { gains: 0, losses: 0 };
  const coins = { sure: 0, most: 0, unsure: false };
  for (const r of known) {
    const range = rangeOf(r, data, data.year);
    if (r.kind === 'crypto') {
      coins.most += Math.max(0, range.most);
      if (range.least === range.most) coins.sure += Math.max(0, range.most);
      else coins.unsure = true;
    } else if (r.country === '?') {
      apart += Math.max(0, range.most);
      loose = { gains: loose.gains + Math.max(0, range.most), losses: range.least === -Infinity ? Infinity : loose.losses + Math.max(0, -range.least) };
    } else if (r.kind === null) {
      // It may be crypto, whose loss lowers nothing and whose small gains are free
      into(r.country, { least: range.least < rulesFor(data.year)!.cryptoExempt.perSale ? Math.min(0, range.least) : range.least, most: 0 });
      apart += Math.max(0, range.most);
    } else into(r.country, range);
  }
  for (const e of data.extra ?? []) into(e.country, { least: e.most === undefined ? e.lei : -Infinity, most: Math.max(e.lei, e.most ?? e.lei) });
  const over = (of: (r: Range) => number) => [...sets.values()].reduce((s, r) => s + Math.max(0, of(r)), 0);
  const lossLeft = [...sets.values()].reduce((s, r) => s + Math.max(0, -r.least), 0);
  const least = Math.max(0, over((r) => r.least) + Math.max(0, loose.gains - lossLeft) - loose.losses);
  const exempt = rulesFor(data.year)!.cryptoExempt.perYear;
  return {
    least: Math.min(taxable.gains, least) + (coins.unsure ? (coins.sure > exempt ? coins.sure : 0) : taxable.crypto),
    most: Math.max(taxable.gains, over((r) => r.most) + apart) + (coins.unsure ? coins.most : taxable.crypto),
  };
}

/** Whether what is left of a loss in `country` can rest on this pair, for the sales of an earlier `year` */
function touches(data: YearData, pair: Unsure<TaxTrade>, results: Result[], year: number, country: string) {
  const here = (code: string) => code === country || code === '?';
  const days = pair.rows.map((t) => t.at.slice(0, 10));
  const sold = pair.rows.some((t) => {
    const kind = kindOf(t, data.accounts, data.inputs);
    const where = countryOf({ broker: t.broker, id: t.holding, kind, country: t.country }, data.rule, data.inputs);
    return Number(t.at.slice(0, 4)) === year && t.realized !== 0 && kind !== 'crypto' && here(where);
  });
  return sold || results.some(
    (r) =>
      r.holding === pair.holding && r.countYear === year && r.kind !== 'crypto' && here(r.country) &&
      (days.includes(r.on) || (r.basis === 'average' && days.some((d) => Number(d.slice(0, 4)) < year))),
  );
}

/** A cancellation and the trades it may be about, as one thing in doubt */
const asPair = ({ cancel, maybe }: UnclearCancel<TaxTrade>): Unsure<TaxTrade> => ({ broker: cancel.broker, holding: cancel.holding, on: cancel.at.slice(0, 10), key: cancel.id, rows: [cancel, ...maybe] });

/** An assigned option's shares count in its year, or in the next when sold in the last days */
function aloneIn(t: TaxTrade, year: number) {
  const day = t.at.slice(0, 10);
  const own = Number(day.slice(0, 4));
  return own === year || (own === year - 1 && day > lastSellDay(own, t.currency));
}

/** Losses typed in, used up oldest first, up to the share of each later year's net gain. */
function carry(data: YearData, results: Result[], netNow: Map<string, number>, unsure: Unsure<TaxTrade>[], cancels: Unsure<TaxTrade>[], alone: TaxTrade[]) {
  // The pairs that make a loss unknown, so that they are shown
  const relied = new Set<Unsure<TaxTrade>>();
  const uncovered = new Set<number>();
  const held = (['ibkr', 'etoro'] as const).filter((b) => data.accounts.some((a) => a.broker === b) || data.trades.some((t) => t.broker === b));
  const carried: CarriedLoss[] = [];
  const unchecked = new Set<number>();
  const unknownYears = new Set<number>();
  const unknownIn = new Set<string>();
  let byBroker = false;
  let assignedAlone = false;
  let otherDoubt = false;
  let etoroOnly = true;
  const byCountry = new Map<string, TaxInputs['losses']>();
  for (const l of data.inputs.losses) {
    const from = l.leftAtStartOf ?? l.year + 1;
    if (l.year >= data.year || from > data.year) continue;
    byCountry.set(l.country, [...(byCountry.get(l.country) ?? []), l]);
  }
  const lasts = (l: TaxInputs['losses'][number]) => l.year + lossYears(rulesFor(data.year)!, l.year);
  for (const [country, typed] of byCountry) {
    const current = typed.filter((l) => lasts(l) >= data.year);
    // One that has run out since still went first in the years it shared with these
    const list = typed.filter((l) => lasts(l) >= data.year || current.some((c) => (c.leftAtStartOf ?? c.year + 1) <= lasts(l)));
    if (!current.length) continue;
    const vintages = list
      .sort((a, b) => a.year - b.year)
      .map((l) => ({ loss: l, from: l.leftAtStartOf ?? l.year + 1, left: l.amount, before: 0, now: 0, unknown: false, leftUnsure: false }));
    // A year in doubt leaves unknown what could be used in it, and not what was typed as left later. Later
    // years are still looked at, to say what is missing.
    for (let year = Math.min(...vintages.map((v) => v.from)); year <= data.year; year++) {
      const rules = rulesFor(year);
      const usable = vintages.filter((v) => v.from <= year && year - v.loss.year <= lossYears(rules ?? rulesFor(data.year)!, v.loss.year) && v.left > 0);
      if (!usable.length) continue;
      if (year < data.year) {
        const pairs = unsure.filter((p) => touches(data, p, results, year, country));
        for (const p of pairs) relied.add(p);
        // The money of an option that ended in shares that aren't here
        const lost = alone.some((t) => aloneIn(t, year) && [country, '?'].includes(countryOf({ broker: t.broker, id: t.holding, kind: 'option', country: t.country }, data.rule, data.inputs)));
        assignedAlone ||= lost;
        // A sale that can't be turned into lei, or placed in a country, may or may not have used the loss
        const otherwise =
          pairs.length > 0 ||
          cancels.some((p) => touches(data, p, results, year, country)) ||
          results.some(
            (r) =>
              r.countYear === year && r.kind !== 'crypto' && (r.country === country || r.country === '?') &&
              (r.amount === null || r.country === '?' || leiRate(data, r.currency, year) === null),
          );
        otherDoubt ||= otherwise;
        const doubtful = lost || otherwise;
        // Nor is it known with part of the year's sales missing
        const needed: BrokerId[] = data.rule === 'broker' ? held.filter((b) => brokerCountry[b] === country) : [...held];
        const missing = coverage(data, year).filter((c) => needed.includes(c.broker) && c.status !== 'whole');
        const partial = missing.length > 0;
        // With only the last days of the year before missing, that year's statement has them
        for (const c of missing) uncovered.add(c.late ? year - 1 : year);
        if (missing.some((c) => c.broker !== 'etoro')) etoroOnly = false;
        if (doubtful || partial) {
          unknownYears.add(year);
          unknownIn.add(country);
          for (const v of usable) v.unknown = true;
        }
        if (usable.every((v) => v.unknown)) continue;
        // With no broker at all, there is nothing to say whether the year had sales
        const untold = !needed.length && !results.some((r) => r.countYear === year && r.amount !== null);
        // Without the year's rules, only that there was no gain says that none of the loss was used
        if (untold || (!rules && netOf(results, data, year, country).most > 0)) {
          unchecked.add(year);
          for (const v of usable) v.unknown = true;
          continue;
        }
      }
      // A year without rules has no share to use a loss by
      if (!rules) continue;
      const before = year === data.year ? null : netOf(results, data, year, country);
      const roomFor = (net: number) => round2(Math.max(0, net) * rules.lossCarry.share);
      // Oldest first. What the unknown ones have left could be anything up to what they started with.
      let older = 0;
      let perhaps = 0;
      for (const v of usable) {
        const left = v.left;
        const take = (net: number, ahead: number) => Math.min(left, round2(Math.max(0, roomFor(net) - ahead)));
        const used = take(before ? before.net : (netNow.get(country) ?? 0), older);
        if (before && !v.unknown) {
          const most = take(before.most, older);
          // What can't be told is how much of the loss a gain used that isn't sure itself
          if (take(before.least, older) !== most) {
            unknownYears.add(year);
            unknownIn.add(country);
            byBroker = true;
          }
          v.unknown = take(before.least, older + perhaps) !== most;
        }
        if (v.unknown) {
          perhaps += left;
          continue;
        }
        older += left;
        v.left = round2(left - used);
        if (year === data.year) {
          v.now = used;
          v.leftUnsure = take(netNow.get(country) ?? 0, older - left + perhaps) !== used;
        } else v.before = round2(v.before + used);
      }
    }
    for (const v of vintages.filter((x) => lasts(x.loss) >= data.year)) {
      carried.push({
        lossYear: v.loss.year,
        country,
        typed: v.loss.amount,
        usedBefore: v.before,
        usedNow: v.unknown ? 0 : v.now,
        left: v.unknown ? 0 : v.left,
        lastYear: lasts(v.loss),
        ...(v.unknown ? { unknown: true } : v.leftUnsure && { leftUnsure: true as const }),
      });
    }
  }
  return {
    carried: carried.sort((a, b) => a.lossYear - b.lossYear || a.country.localeCompare(b.country)),
    unchecked: [...unchecked].sort(),
    unknown: unknownIn.size
      ? {
          code: 'carriedUnknown' as const,
          years: [...unknownYears].sort(),
          countries: [...unknownIn].sort(),
          ...(uncovered.size > 0 && { uncovered: [...uncovered].sort() }),
          ...(uncovered.size > 0 && etoroOnly && { etoroOnly: true as const }),
          ...(assignedAlone && !otherDoubt && !byBroker && { assignedAlone: true as const }),
          ...(byBroker && { brokerFigures: true as const }),
        }
      : null,
    relied,
  };
}

/**
 * Which part of the year the sales history covers, per connected broker. Only what is proven: the days
 * the broker's answers really held, and added files that could be read whole.
 */
function coverage(data: YearData, year = data.year): Extract<TaxGap, { code: 'coverage' }>[] {
  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const running = data.today <= end;
  return (['ibkr', 'etoro'] as const).flatMap((broker): Extract<TaxGap, { code: 'coverage' }>[] => {
    const account = data.accounts.find((a) => a.broker === broker);
    const own = data.trades.filter((t) => t.broker === broker);
    if (!account && !own.length) return [];
    const { spans, damaged: files } = coveredSpans(broker, data.accounts, data.trades, data.inputs, data.dividends);
    // Coins trade every day, so no weekend can be taken for quiet. eToro has them for everyone.
    const coins = broker === 'etoro' || [...own, ...(account?.holdings ?? [])].some((x) => x.form === 'crypto') || data.inputs.instruments.some((i) => i.kind === 'crypto' && (own.some((t) => t.holding === i.holding) || account?.holdings.some((h) => h.id === i.holding)));
    const lastDay = coins ? end : lastBusinessDay(year);
    const merged = joinedSpans(spans, coins);
    const within = merged.filter((s) => s.to >= start && s.from <= end);
    const damaged = files.filter((s) => s.to >= start && s.from <= end);
    const unreadable = damaged.reduce((n, s) => n + s.unreadable!, 0);
    const lost = unreadable ? { unreadable } : {};
    const gap = { code: 'coverage' as const, broker: broker as BrokerId };
    const best = within.at(-1);
    const clip = (from: string, to: string) => ({ from: from > start ? from : start, to: to < end ? to : end });
    if (!best) {
      if (damaged.length) {
        const dates = clip(damaged.map((s) => s.from).sort()[0], damaged.map((s) => s.to).sort().at(-1)!);
        return [{ ...gap, status: 'part' as const, ...dates, statement: true, ...lost }];
      }
      const some = own.some((t) => t.at.startsWith(String(year)));
      return [{ ...gap, status: some ? ('part' as const) : ('none' as const), from: null, to: null, statement: false }];
    }
    const { from, to } = clip(within[0].from, best.to);
    // New Year's Day has no trading, so a report may well start the day after
    const mostly = within.length === 1 && from <= (coins ? start : trading(start));
    // Shares sold in the last days of the year before are paid for in this one, and count in it
    const last = `${year - 1}-12-31`;
    const before = shift(within[0].from, -1);
    const late = { from: lateSales(year), to: before < last ? before : last };
    const fromStart = mostly && within[0].from <= late.from;
    const status = !fromStart ? 'part' : to >= lastDay ? 'whole' : running ? 'soFar' : 'part';
    return [{ ...gap, status: status as 'whole' | 'soFar' | 'part', from, to, statement: best.statement, ...lost, ...(mostly && !fromStart && (running || to >= lastDay) ? { late } : {}) }];
  });
}

/**
 * The first day of the year before whose share sales can count in `year`. By the slowest payment there is,
 * not only that of the currencies seen: a sale that isn't here can't show its currency.
 */
const lateSales = (year: number) => trading(shift(lastSellDay(year - 1, 'EUR'), 1));

export function cassOf(rules: YearRules, parts: RealTaxCass['parts'], certainty: TaxCertainty): RealTaxCass {
  const income = round2(parts.gains + parts.crypto + parts.dividends + (parts.other ?? 0));
  const steps = cassSteps(rules);
  const reached = steps.reduce((found, s, i) => (income >= s.from ? i : found), -1);
  const next = steps[reached + 1];
  return { income, parts, steps, reached, contribution: reached < 0 ? 0 : steps[reached].contribution, toNext: next ? round2(next.from - income) : null, certainty };
}

/** Null when the year has no rules. */
export function computeYear(data: YearData): RealTaxFigures | null {
  const rules = rulesFor(data.year);
  if (!rules) return null;
  const { results: all, premiums, unclear: cancels } = workedOut(data.trades, data.accounts, data.rule, data.inputs);
  const mine = all.filter((r) => r.countYear === data.year);

  const countries = new Map<string, RealTaxCountry>();
  const country = (code: string) => {
    const found = countries.get(code) ?? emptyCountry(code);
    countries.set(code, found);
    return found;
  };
  const left = new Map<string, TaxLeftOut>();
  const leaveOut = (what: TaxLeftOut['what'], currency: string, amount: number) => {
    if (!amount) return;
    const key = `${what}:${currency}`;
    left.set(key, { what, currency, amount: round2((left.get(key)?.amount ?? 0) + amount) });
  };

  const crypto: RealTaxFigures['crypto'] = { gains: 0, losses: 0, exempt: 0, taxable: 0, tax: 0, sales: 0, unknown: 0 };
  const cryptoGains: number[] = [];
  // Countries, and crypto, with a sale that couldn't be counted
  const lost = new Set<string>();
  let lostCrypto = false;
  const results: RealTaxResult[] = mine.map((result) => {
    const { countYear: _, feeUnknown: __, why: ___, other: ____, ...r } = result;
    const lei = leiOf(result, data, data.year);
    const into = r.kind === 'crypto' ? crypto : country(r.country);
    into.sales += 1;
    if (lei === null) {
      if (r.kind === 'crypto') lostCrypto = true;
      else {
        lost.add(r.country);
        if (r.amount !== null) country(r.country).leftOut = true;
      }
    }
    if (r.amount === null) into.unknown += 1;
    else if (lei === null) leaveOut(r.amount > 0 ? 'gain' : 'loss', r.currency, Math.abs(r.amount));
    else {
      put(into, lei);
      if (isUnsure(result)) into.unsure = true;
      if (r.kind === 'crypto') {
        if (lei > 0) cryptoGains.push(lei);
      } else if (r.kind === 'option') country(r.country).options = round2(country(r.country).options + lei);
    }
    return { ...r, lei };
  });
  for (const e of data.extra ?? []) {
    const c = country(e.country);
    put(c, e.lei);
    if (e.most !== undefined) c.unsure = true;
  }

  // Dividends: the connection's and the statements', and what was typed for eToro
  const matched = matchDividends(data.dividends, data.inputs.answers);
  const dividends = [
    ...matched.counted
      .filter((d) => d.broker !== 'xtb' && Number(d.paidOn.slice(0, 4)) === data.year)
      .map((d) => ({ country: data.inputs.instruments.find((i) => i.holding === d.holding)?.country ?? d.country ?? '?', currency: d.currency, gross: d.gross, withheld: d.withheld })),
    ...data.inputs.dividends.filter((d) => d.year === data.year),
  ];
  const lostDividends = new Set<string>();
  const rounding = new Map<string, number>();
  for (const d of dividends) {
    const rate = leiRate(data, d.currency, data.year);
    if (rate === null) {
      leaveOut('dividends', d.currency, d.gross);
      leaveOut('withheld', d.currency, d.withheld);
      lostDividends.add(d.country);
      country(d.country).leftOut = true;
      continue;
    }
    const into = country(d.country).dividends;
    into.gross = round2(into.gross + d.gross * rate);
    into.withheld = round2(into.withheld + d.withheld * rate);
    rounding.set(d.country, (rounding.get(d.country) ?? 0) + 0.01 * rate);
  }

  for (const c of countries.values()) c.net = round2(c.gains - c.losses);
  const netNow = new Map([...countries.values()].map((c) => [c.country, c.net]));
  const checked = tradesToCheck(data.trades, data.inputs.answers);
  const { carried, unchecked, unknown: carryGap, relied } = carry(data, all, netNow, checked.unsure, cancels.map(asPair), premiums.alone);

  const treatyUnknown: string[] = [];
  let usOver = false;
  for (const code of new Set(carried.filter((l) => l.left > 0 || l.usedNow > 0 || l.unknown).map((l) => l.country))) country(code);
  for (const c of countries.values()) {
    const own = carried.filter((l) => l.country === c.country);
    c.carriedUsed = round2(own.reduce((s, l) => s + l.usedNow, 0));
    c.carryUnknown = own.some((l) => l.unknown);
    if (c.country === '?') {
      // Not known to be the same country, so no loss is set against a gain
      c.taxable = c.gains;
    } else {
      c.taxable = round2(Math.max(0, c.net) - c.carriedUsed);
      c.newLoss = round2(Math.max(0, -c.net));
    }
    c.tax = wholeLei(c.taxable * rules.gainsRate);
    c.lossLeft = round2(c.newLoss + own.filter((l) => l.lastYear > data.year).reduce((s, l) => s + l.left, 0));

    const d = c.dividends;
    const gross = Math.max(0, d.gross);
    const withheld = Math.max(0, d.withheld);
    d.treatyRate = treatyRates[c.country] ?? null;
    d.tax = round2(gross * rules.dividendRate);
    const cap = d.treatyRate === null ? d.tax : gross * d.treatyRate;
    // Statements round to cents, so each payment may be a cent over the treaty rate
    d.credit = round2(Math.min(d.tax, withheld <= cap + (rounding.get(c.country) ?? 0) + 1e-9 ? withheld : cap));
    d.due = wholeLei(d.tax - d.credit);
    if (d.treatyRate === null && withheld > 0) treatyUnknown.push(c.country);
    if (c.country === 'US' && withheld > gross * 0.12) usOver = true;
  }

  const smallOnly = crypto.gains <= rules.cryptoExempt.perYear;
  crypto.exempt = smallOnly ? round2(cryptoGains.filter((g) => g < rules.cryptoExempt.perSale).reduce((s, g) => s + g, 0)) : 0;
  crypto.taxable = round2(crypto.gains - crypto.exempt);
  crypto.tax = wholeLei(crypto.taxable * rules.cryptoRate);

  const list = [...countries.values()].sort((a, b) => a.country.localeCompare(b.country));
  const add = (f: (c: RealTaxCountry) => number) => round2(list.reduce((s, c) => s + f(c), 0));
  const totals = {
    net: add((c) => c.net),
    taxable: add((c) => c.taxable),
    gainsTax: add((c) => c.tax),
    cryptoTax: crypto.tax,
    dividendsGross: add((c) => c.dividends.gross),
    withheld: add((c) => c.dividends.withheld),
    dividendTaxDue: add((c) => c.dividends.due),
    taxDue: 0,
    newLosses: add((c) => c.newLoss),
    lossesLeft: add((c) => c.lossLeft),
  };
  totals.taxDue = totals.gainsTax + totals.cryptoTax + totals.dividendTaxDue;

  /* ---------- What is missing ---------- */

  const covered = coverage(data);
  // Only what can touch this year: a day in it, a sale counted in it, or an earlier day that an average
  // price or what is left of a loss is built on
  const about = (u: Unsure<TaxTrade>) => {
    const days = u.rows.map((t) => t.at.slice(0, 10));
    return (
      relied.has(u) ||
      days.some((d) => Number(d.slice(0, 4)) === data.year) ||
      mine.some((r) => r.holding === u.holding && (days.includes(r.on) || (r.basis === 'average' && Number(u.on.slice(0, 4)) < data.year)))
    );
  };
  const unsure = checked.unsure.filter(about);
  const unsureDividends = matched.unsure.filter((d) => Number(d.on.slice(0, 4)) === data.year);
  const doubtfulDividends = new Set(
    unsureDividends.map((d) => data.inputs.instruments.find((i) => i.holding === d.holding)?.country ?? d.country ?? '?'),
  );
  // Corrections whose payment isn't saved, or that may be counted already
  const unclear = matched.counted.filter((d) => d.broker !== 'xtb' && Number(d.paidOn.slice(0, 4)) === data.year && (isDoubtful(d) || matched.differ.has(d)));
  for (const d of unclear) doubtfulDividends.add(data.inputs.instruments.find((i) => i.holding === d.holding)?.country ?? d.country ?? '?');
  // Assigned this year, or opened in it
  const undone = cancels.filter((c) => about(asPair(c)));
  const alone = premiums.alone.filter((t) => aloneIn(t, data.year));
  const missingHistory = covered.some((c) => c.status === 'part' || c.status === 'none');
  const doubtful = new Set([...unsure.map((u) => u.holding), ...undone.map((u) => u.cancel.holding)]);
  const doubtfulIn = new Set(mine.filter((r) => doubtful.has(r.holding) && r.kind !== 'crypto').map((r) => r.country));
  if (mine.some((r) => doubtful.has(r.holding) && r.kind === 'crypto')) lostCrypto = true;
  // A sale or dividend with no known country could belong to any of them
  const homeless = mine.some((r) => r.country === '?' && r.kind !== 'crypto');
  const homelessDividends = dividends.some((d) => d.country === '?');
  const count = (broker: BrokerId, test: (r: Result) => boolean) => mine.filter((r) => r.broker === broker && test(r)).length;
  const unknownKinds = new Map<string, Extract<TaxGap, { code: 'unknownKind' }>['items'][number]>();
  for (const r of mine.filter((r) => r.kind === null)) {
    const item = unknownKinds.get(r.holding) ?? { broker: r.broker, holding: r.holding, sales: 0, lastOn: r.on };
    item.sales += 1;
    if (r.on > item.lastOn) item.lastOn = r.on;
    unknownKinds.set(r.holding, item);
  }
  const hasEtoro = data.accounts.some((a) => a.broker === 'etoro') || data.trades.some((t) => t.broker === 'etoro');
  const etoroTyped = data.inputs.dividends.some((d) => d.year === data.year);
  const dividendsUntold = missingHistory || (hasEtoro && !etoroTyped);
  for (const c of list) {
    c.gainsPartial = missingHistory || undone.length > 0 || alone.length > 0 || lost.has(c.country) || doubtfulIn.has(c.country) || (c.country !== '?' && homeless);
    c.dividendsPartial = dividendsUntold || lostDividends.has(c.country) || doubtfulDividends.has(c.country) || (c.country !== '?' && homelessDividends);
  }
  const partial = {
    gains: missingHistory || undone.length > 0 || alone.length > 0 || homeless || lost.size > 0 || doubtfulIn.size > 0,
    dividends: dividendsUntold || homelessDividends || lostDividends.size > 0 || unsureDividends.length > 0 || unclear.length > 0,
    crypto: missingHistory || lostCrypto,
  };
  const other = data.inputs.otherIncome.find((o) => o.year === data.year)?.amount ?? null;
  const xtb = data.accounts.some((a) => a.broker === 'xtb');
  const currencies = [...new Set([...left.values()].map((l) => l.currency))].sort();

  const gaps: TaxGap[] = [{ code: 'xtbNotIncluded', held: xtb }, ...covered];
  if (hasEtoro) gaps.push({ code: 'etoroNoDividends', typed: etoroTyped });
  for (const broker of ['ibkr', 'etoro'] as const) {
    const results_ = count(broker, (r) => r.amount === null);
    const fees = count(broker, (r) => r.feeUnknown);
    if (results_) gaps.push({ code: 'unknownResult', broker, count: results_ });
    if (fees) gaps.push({ code: 'unknownFee', broker, count: fees });
  }
  const fifo = mine.filter((r) => r.why && r.amount !== null);
  const cfds = mine.filter((r) => r.kind === 'cfd' && r.amount !== null).length;
  const [assigned, order, differs, short] = (['assigned', 'order', 'differs', 'short'] as const).map((why) => fifo.filter((r) => r.why === why).length);
  if (fifo.length) gaps.push({ code: 'brokerFigures', count: fifo.length, ...(assigned && { assigned }), ...(order && { order }), ...(differs && { differs }), ...(short && { short }) });
  if (cfds) gaps.push({ code: 'cfdFigures', count: cfds });
  if (undone.length) {
    gaps.push({ code: 'cancelUnclear', items: undone.map(({ cancel: c }) => ({ broker: c.broker, holding: c.holding, on: c.at.slice(0, 10), qty: c.qty, price: c.price, currency: c.currency })) });
  }
  if (alone.length) gaps.push({ code: 'assignedAlone', count: alone.length });
  if (premiums.premiums.some((p) => movesYear(p, all, data))) gaps.push({ code: 'assignedPremium' });
  const nowhere = mine.filter((r) => r.country === '?' && r.kind !== 'crypto').length + dividends.filter((d) => d.country === '?').length;
  if (nowhere) gaps.push({ code: 'unknownCountry', count: nowhere });
  if (unknownKinds.size) gaps.push({ code: 'unknownKind', items: [...unknownKinds.values()] });
  if (currencies.length) gaps.push({ code: 'missingRate', currencies });
  if (other === null) gaps.push({ code: 'otherIncomeNotTyped' });
  if (treatyUnknown.length) gaps.push({ code: 'treatyUnknown', countries: treatyUnknown.sort() });
  if (usOver) gaps.push({ code: 'usOverWithheld' });
  if (carryGap) gaps.push(carryGap);
  if (unchecked.length) gaps.push({ code: 'carriedUnchecked', years: unchecked });
  if (rules.secondary) gaps.push({ code: 'secondarySources' });
  if (unsure.length) {
    gaps.push({
      code: 'tradesToCheck',
      items: unsure.map(({ key, broker, holding, on, rows }) => ({
        key,
        broker,
        holding,
        on,
        currency: rows[0].currency,
        rows: rows.map((t) => ({ from: fromFile(t) ? ('statement' as const) : ('connection' as const), at: t.at, qty: t.qty, price: t.price, realized: t.realized })),
      })),
    });
  }
  if (unsureDividends.length) gaps.push({ code: 'dividendsToCheck', items: unsureDividends.map(({ country: _, ...d }) => d) });

  if (unclear.length) {
    gaps.push({ code: 'dividendsUnclear', items: unclear.map((d) => ({ holding: d.holding, on: d.paidOn, currency: d.currency, gross: d.gross, withheld: d.withheld })) });
  }

  // A missing sale or part of the year could be a loss as well as a gain
  const eitherWay =
    mine.some((r) => r.amount === null) ||
    unsure.length > 0 ||
    unsureDividends.length > 0 ||
    unclear.length > 0 ||
    alone.length > 0 ||
    undone.length > 0 ||
    [...left.values()].some((l) => l.what === 'gain' || l.what === 'loss') ||
    covered.some((c) => c.status === 'part' || c.status === 'none');
  const onlyMore = xtb || other === null || (hasEtoro && !etoroTyped) || left.size > 0;
  const sure: TaxCertainty = eitherWay ? 'unknown' : onlyMore ? 'atLeast' : 'estimate';
  // Losses in one country don't lower another's gain here either
  const parts = {
    gains: add((c) => (c.country === '?' ? c.gains : Math.max(0, c.net))),
    crypto: crypto.taxable,
    // What was paid, less the tax withheld: tax code, Art. 170 (4) (d)
    dividends: add((c) => Math.max(0, Math.max(0, c.dividends.gross) - Math.max(0, c.dividends.withheld))),
    other,
  };
  // A gain that can be another figure matters to CASS only when that reaches another step
  const range = gainsRange(mine, data, parts);
  const reached = (gains: number) => cassOf(rules, { ...parts, gains, crypto: 0 }, sure).reached;
  const moves = !eitherWay && reached(range.least) !== reached(range.most);
  const certainty: TaxCertainty = moves ? 'unknown' : sure;
  const cass: RealTaxCass = { ...cassOf(rules, parts, certainty), ...(moves && { gainsOnly: true as const }), ...(range.most - range.least > 0.01 && { unsure: true as const }) };
  const lower = cassOf(rules, { ...parts, gains: totals.taxable }, certainty).contribution;
  if (lower !== cass.contribution) gaps.push({ code: 'carriedAndCass', contribution: lower });

  const lateFunds = mine.filter((r) => r.kind === 'fund' && r.on > lastSellDay(data.year, r.currency)).length;
  if (lateFunds) gaps.push({ code: 'lateFundSale', count: lateFunds });

  const answered = [
    ...checked.answered.filter(about).map((p) => ({ key: p.key, what: 'trade' as const, holding: p.holding, on: p.on, same: p.same })),
    ...matched.answered
      .filter((d) => Number(d.on.slice(0, 4)) === data.year)
      .map((d) => ({ key: d.key, what: 'dividend' as const, holding: d.holding, on: d.on, same: d.same })),
  ];
  return { countries: list, crypto, carried, partial, totals, cass, results: results.sort((a, b) => b.on.localeCompare(a.on)), leftOut: [...left.values()], gaps, answered };
}

/** Whether an option's premium would count in another year than `data.year` if it were a gain of its own, or the other way round */
function movesYear(p: Premium, all: Result[], data: YearData) {
  const [broker, id] = p.shares.split('|');
  const sold = all.filter((r) => r.broker === broker && r.holding === id && (p.sold ? r.on === p.on : r.on >= p.on)).map((r) => r.countYear);
  const held = !p.sold && data.accounts.some((a) => a.broker === broker && a.holdings.some((h) => h.id === id));
  const opened = (p.opened.length ? p.opened : [p.on]).map((d) => Number(d.slice(0, 4)));
  const elsewhere = (years: number[]) => years.some((y) => y !== data.year);
  return (opened.includes(data.year) && (held || elsewhere(sold))) || (sold.includes(data.year) && elsewhere(opened));
}

/**
 * A statement and the connection give a dividend the same id, unless the statement had no instrument
 * number. Such a one is taken for one of the connection's with the same day, amount and country, one
 * for one. When the names don't confirm it, the owner is asked.
 */
export function matchDividends(dividends: BookDividend[], answers: Answer[] = []) {
  const loose = (d: BookDividend) => d.holding.startsWith('ibkr:csv-');
  const named = (a: BookDividend, b: BookDividend) => !!a.name && a.name.toUpperCase() === b.name?.toUpperCase();
  const same = (a: BookDividend, b: BookDividend) =>
    a.paidOn === b.paidOn && a.currency === b.currency && Math.abs(a.gross - b.gross) < 0.005 && (!a.country || !b.country || a.country === b.country);
  const gone = new Set<BookDividend>();
  const used = new Set<BookDividend>();
  // Counted with a tax the other listing doesn't agree with
  const differ = new Set<BookDividend>();
  const unsure: (DividendPair & { country: string | null })[] = [];
  const answered: (DividendPair & { country: string | null; same: boolean })[] = [];
  for (const sure of [true, false]) {
    for (const other of dividends.filter((d) => !loose(d))) {
      if (used.has(other)) continue;
      const found = dividends.find((d) => loose(d) && !gone.has(d) && same(d, other) && (!sure || named(d, other)));
      if (!found) continue;
      used.add(other);
      gone.add(found);
      // Cancelled in full in both: nothing is counted, whichever it is
      if ([found, other].every((d) => Math.abs(d.gross) < 0.005 && Math.abs(d.withheld) < 0.005)) continue;
      const taxed = Math.abs(found.withheld - other.withheld) >= 0.005;
      if (sure) {
        if (taxed) differ.add(other);
        continue;
      }
      const key = [found, other].map((d) => [d.id, d.gross, d.withheld].join(',')).join(' ');
      const pair = { key, holding: found.holding, on: found.paidOn, currency: found.currency, gross: found.gross, names: [found.name ?? '', other.name ?? ''], country: found.country };
      const answer = answers.find((a) => a.key === key);
      if (!answer) unsure.push(pair);
      else {
        answered.push({ ...pair, same: answer.same });
        if (!answer.same) gone.delete(found);
        else if (taxed) differ.add(other);
      }
    }
  }
  return { counted: dividends.filter((d) => !gone.has(d)), unsure, answered, differ };
}

export const countedDividends = (dividends: BookDividend[], answers?: Answer[]) => matchDividends(dividends, answers).counted;
