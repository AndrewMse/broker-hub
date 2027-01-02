import { calendarDay, calendarDistance } from '../book/answers/option-dates.ts';
import type { Market } from '../book/market.ts';
import { oldShares, splitsIn, splitsKnown } from '../book/splits.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { halfSplit } from '../book/value.ts';
import { brokerInfo } from '../brokers/info.ts';
import { calendarDaysOld, STALE_AFTER_DAYS } from '../logic/overview.ts';
import { hasExpired, newYork } from '../logic/options.ts';
import { dayIn } from '../tax/dates.ts';

/**
 * What deserves a look, most urgent first, one sentence each. It never says what to buy or sell.
 * Pure: time, market figures and tax dates are passed in, and so is the way money and dates are written.
 */

export type WorthScreen = 'options' | 'calendar' | 'brokers' | 'declaration' | 'closeLoss';

export interface WorthItem {
  id: string;
  /** Lower is more urgent */
  rank: number;
  /** Days until it matters, for the order within a rank */
  days: number;
  text: string;
  to: WorthScreen;
}

export interface WorthInput {
  accounts: BookAccount[];
  market: Market;
  now: Date;
  /** Only when there are figures to declare: the year they are for and the last day to do it */
  declaration: { year: number; by: string } | null;
  /** Only when closing a loss could help: the last day a sale still counts for this tax year */
  lossDay: { year: number; day: string } | null;
  money: (amount: number, currency: string) => string;
  date: (day: string) => string;
}

/** Within this share of the agreed price counts as close to it */
const close = 0.05;
const soonDays = 7;
const taxDays = 45;

const when = (days: number) => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);

/** In the shares the agreed price was made for, also right after a split. Null while the split or the price can't be told. */
function spotOf(account: BookAccount, h: BookHolding, market: Market) {
  if (!h.code || !splitsKnown(account, h.code, market)) return null;
  const splits = splitsIn(market);
  const quote = market.quotes.get(h.code);
  if (quote && halfSplit(quote, splits.get(h.code)?.splits ?? [])) return null;
  const found = quote ?? market.facts.get(h.code);
  return found && found.listing.currency === h.currency && found.price > 0 ? found.price * oldShares(account, h, splits) : null;
}

export function worthALook({ accounts, market, now, declaration, lossDay, money, date }: WorthInput): WorthItem[] {
  const items: WorthItem[] = [];
  const add = (id: string, rank: number, days: number, to: WorthScreen, text: string) => items.push({ id, rank, days, to, text });
  // Options trade by New York's calendar, tax dates follow Romania's
  const today = calendarDay(now, newYork);
  const here = dayIn(now, 'Europe/Bucharest');
  const dividends = new Set<string>();

  const options = accounts
    .flatMap((a) => a.holdings)
    .filter((h) => h.option && h.qty !== 0 && !hasExpired(h.option.expiry, now))
    .sort((a, b) => a.option!.expiry.localeCompare(b.option!.expiry));

  for (const h of options) {
    const o = h.option!;
    const days = calendarDistance(today, o.expiry);
    const sold = h.qty < 0;
    const name = `Your ${h.code ?? h.name} ${o.kind}`;
    const at = money(o.strike, h.currency);
    const id = `option:${h.broker}:${h.id}`;
    const soon = days <= soonDays;
    const spot = spotOf(accounts.find((a) => a.broker === h.broker)!, h, market);
    const past = spot !== null && (o.kind === 'put' ? spot < o.strike : spot > o.strike);
    const near = spot !== null && !past && Math.abs(spot / o.strike - 1) <= close;

    if (!sold) {
      if (soon) add(id, 5, days, 'options', `${name} at ${at}, which you bought, expires ${when(days)}.`);
    } else if (past) {
      add(id, soon ? 1 : 3, days, 'options', `${name} is past its agreed price of ${at} and expires ${when(days)}.`);
    } else if (near) {
      add(id, soon ? 4 : 6, days, 'options', `${name} is close to its agreed price of ${at} and expires ${when(days)}.`);
    } else if (soon) {
      add(id, 5, days, 'options', `${name} at ${at} expires ${when(days)}${spot === null ? ', and the share price isn’t known right now' : ''}.`);
    } else if (spot === null) {
      add(id, 9, days, 'options', `${name} at ${at} couldn’t be checked against the share price.`);
    }

    const dividend = h.code ? market.facts.get(h.code)?.dividendNextGuess : null;
    if (sold && o.kind === 'call' && dividend && dividend >= today && dividend <= o.expiry && !dividends.has(h.code!)) {
      dividends.add(h.code!);
      add(`dividend:${h.code}`, past ? 2 : 6, calendarDistance(today, dividend), 'calendar',
        `${h.code} may pay a dividend around ${date(dividend)}, before your call expires.`);
    }
  }

  for (const a of accounts) {
    const age = calendarDaysOld(a.asOf, now);
    if (age !== null && age > STALE_AFTER_DAYS) {
      add(`old:${a.broker}`, 8, 0, 'brokers', `Your ${brokerInfo[a.broker].name} figures are ${age} days old.`);
    }
  }

  if (lossDay) {
    const days = calendarDistance(here, lossDay.day);
    if (days >= 0 && days <= taxDays) {
      add('lossDay', days <= soonDays ? 2 : 7, days, 'closeLoss',
        `${days === 0 ? 'Today' : date(lossDay.day)} is the last day a sale counts for ${lossDay.year} tax, and closing a loss could lower yours.`);
    }
  }
  if (declaration) {
    const days = calendarDistance(here, declaration.by);
    if (days >= 0 && days <= taxDays) {
      add('declaration', days <= soonDays ? 2 : 7, days, 'declaration',
        `Your ${declaration.year} tax declaration is due ${days <= 1 ? when(days) : `on ${date(declaration.by)}`}.`);
    }
  }
  return items.sort((a, b) => a.rank - b.rank || a.days - b.days || a.id.localeCompare(b.id));
}

/** Whether it is near enough to the end of the year to work out if closing a loss could help */
export const nearYearEnd = (today: string) => calendarDistance(today, `${today.slice(0, 4)}-12-31`) <= taxDays;
