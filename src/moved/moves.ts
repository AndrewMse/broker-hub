import type { BrokerId } from '../api/types.ts';
import { groupKeys } from '../book/groups.ts';
import type { Market } from '../book/market.ts';
import { symbolOf } from '../book/portfolio.ts';
import { oldShares } from '../book/splits.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { newer, valueOf } from '../book/value.ts';
import type { Quote, StockFacts } from '../prices/types.ts';
import { inZone } from '../prices/parse.ts';
import type { DayMove, Known, Left, Moves, Row, Why } from './types.ts';

/** How much each holding moved the total since the close before its latest price. Pure. */

const daysApart = (a: string, b: string) => (Date.parse(a) - Date.parse(b)) / 86_400_000;

/** `dates` are the days of the brokers' prices, whose closes the total compares with */
export function knownFrom(facts: StockFacts, dates: string[] = []): Known {
  const timezone = facts.listing.timezone ?? 'UTC';
  const day = inZone(Date.parse(facts.at) / 1000, timezone).date;
  return {
    price: facts.price,
    at: facts.at,
    previousClose: facts.previousClose,
    previousDay: facts.points.filter((p) => p.date < day).at(-1)?.date ?? null,
    currency: facts.listing.currency,
    timezone,
    coin: facts.listing.type === 'crypto',
    splits: facts.splits,
    closes: facts.points.filter((p, i, all) => i >= all.length - 23 || [...dates, ...facts.splits.map((s) => s.date)].some((d) => Math.abs(daysApart(p.date, d)) <= 10)),
  };
}

const dayBefore = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

interface Effect {
  /** In the holding's currency */
  amount: number;
  change: number | null;
  day: string;
  bought: boolean;
  unplaced: boolean;
  coin: boolean;
  later: boolean;
}

function effectOf(account: BookAccount, h: BookHolding, known: Known | undefined, market: Market): Effect | Why {
  if (!known) return h.stated ? 'noMarket' : 'noPrice';
  if (known.currency !== h.currency) return 'currency';
  const day = inZone(Date.parse(known.at) / 1000, known.timezone).date;
  // Any split since that close leaves the two prices, or the number of shares, counting different things
  if (known.splits.some((s) => s.ratio !== 1 && s.date > (known.previousDay ?? dayBefore(day)))) return 'split';
  // A split the holding's numbers don't know yet: the shares are the old ones, so the prices must be too
  const ratio = oldShares(account, h, market.facts);
  let price = known.price * ratio;
  const previous = known.previousClose ? known.previousClose * ratio : null;
  // The total doesn't rely on that price either
  const counted = valueOf(account, h, market);
  if (!counted.live && h.stated) {
    if (counted.unsettled) return 'jump';
    // The total uses the broker's price: because it is later, or because the one found isn't for the same thing
    const later = !newer({ at: known.at, listing: { timezone: known.timezone } as Quote['listing'] }, h.stated.on);
    if (!later || Math.abs(price / h.stated.price - 1) > 0.5) return 'mismatch';
    const on = h.stated.on.length === 10 ? h.stated.on : inZone(Date.parse(h.stated.on) / 1000, known.timezone).date;
    // A broker's price from after that day, before the exchange opens again, still belongs to it, over a long weekend too
    if (on === day || (h.stated.on.length > 10 && Date.parse(h.stated.on) - Date.parse(known.at) < 4 * 86_400_000)) price = h.stated.price;
  }

  const since = known.previousDay ?? dayBefore(day);
  // As in `book/value.ts`, sums of parts such as 0.1 and 0.2 are matched with a tolerance
  const same = (x: number, y: number) => Math.abs(x - y) <= 1e-12 + 1e-6 * Math.abs(h.qty);
  const total = (lots: BookHolding['lots']) => lots.reduce((sum, l) => sum + l.qty, 0);
  const complete = h.lots.length > 0 && same(total(h.lots), h.qty);
  const recent = h.lots.filter((l) => l.boughtOn !== null && l.boughtOn > since);
  // A day of trading whose close is missing: what moved that day and what moved after can't be told apart
  if (known.previousDay && recent.some((l) => l.boughtOn! < day)) return 'noPrevious';
  // Which purchases are still held can only be told when they add up to what is held
  const placed = complete ? recent.filter((l) => l.price > 0 || l.boughtOn! > day) : [];
  const held = placed.filter((l) => l.boughtOn! <= day);
  const after = placed.filter((l) => l.boughtOn! > day);
  if (after.length && same(total(after), h.qty)) return 'boughtSince';

  const rest = same(total(placed), h.qty) ? 0 : h.qty - total(placed);
  if (rest && previous === null) return 'noPrevious';
  const amount = (rest ? rest * (price - previous!) : 0) + held.reduce((s, l) => s + l.qty * (price - l.price), 0);
  return {
    amount,
    change: previous === null ? null : price / previous - 1,
    day,
    bought: held.length > 0,
    unplaced: recent.length > placed.length,
    coin: known.coin,
    later: after.length > 0,
  };
}

const biggest = (a: Row, b: Row) => Math.abs(b.amount) - Math.abs(a.amount) || a.name.localeCompare(b.name);
const withBroker = (list: BrokerId[], broker: BrokerId) => (list.includes(broker) ? list : [...list, broker]);

/** `rates` is what one unit of each currency is worth in the currency asked for. */
export function movesOf(accounts: BookAccount[], known: Map<string, Known>, rates: Map<string, number>): Moves {
  const holdings = accounts.flatMap((a) => a.holdings);
  const key = groupKeys(holdings);
  // What `splitsAfter` reads
  const facts = new Map([...known].map(([code, k]) => [code, { splits: k.splits, points: k.closes, previousClose: k.previousClose } as StockFacts]));
  // What `valueOf` reads, to tell which holdings the total has no value for
  const market: Market = {
    quotes: new Map([...known].map(([code, k]) => [code, { price: k.price, at: k.at, previousClose: k.previousClose, listing: { currency: k.currency, timezone: k.timezone } } as Quote])),
    rates,
    facts,
    unreached: false,
  };
  const days = new Map<string, Map<string, Row>>();
  const outside = new Map<string, number>();
  const left = new Map<string, Left>();
  let options = 0;

  for (const account of accounts) {
    for (const h of account.holdings) {
      if (h.option) {
        options += 1;
        continue;
      }
      const effect = effectOf(account, h, h.code ? known.get(h.code) : undefined, market);
      const rate = rates.get(h.currency);
      const leftOut = (why: Why) => {
        const id = `${key(h)}:${why}`;
        const old = left.get(id);
        left.set(id, { id, name: old?.name ?? h.name, brokers: withBroker(old?.brokers ?? [], h.broker), why });
      };
      if (typeof effect === 'string' || rate === undefined) {
        leftOut(typeof effect === 'string' ? effect : 'noRate');
        continue;
      }
      if (effect.later) leftOut('someBoughtSince');
      const rows = days.get(effect.day) ?? new Map<string, Row>();
      days.set(effect.day, rows);
      const id = key(h);
      const old = rows.get(id);
      const amount = effect.amount * rate;
      const notInTotal = valueOf(account, h, market).value === null;
      if (notInTotal) outside.set(effect.day, (outside.get(effect.day) ?? 0) + amount);
      const where = notInTotal ? 'all' : null;
      rows.set(id, {
        id,
        symbol: old?.symbol ?? symbolOf(h.code, h.name),
        name: old?.name ?? h.name,
        brokers: withBroker(old?.brokers ?? [], h.broker),
        amount: (old?.amount ?? 0) + amount,
        change: !old ? effect.change : old.change !== null && effect.change !== null && Math.abs(old.change - effect.change) < 0.005 ? old.change : null,
        bought: effect.bought || !!old?.bought,
        unplaced: effect.unplaced || !!old?.unplaced,
        coin: effect.coin,
        later: effect.later || !!old?.later,
        outside: !old || old.outside === where ? where : 'part',
      });
    }
  }

  const list: DayMove[] = [...days]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, rows]) => {
      const sorted = [...rows.values()].sort(biggest);
      return { day, total: sorted.reduce((s, r) => s + r.amount, 0), outside: outside.get(day) ?? null, rows: sorted };
    });
  return {
    days: list,
    options,
    left: [...left.values()].sort((a, b) => a.name.localeCompare(b.name)),
    held: holdings.length,
  };
}

/** Whether a day's total is everything that moved, as far as can be told */
export const partly = (m: Moves) => m.options > 0 || m.left.length > 0;

/**
 * The day the card leads with: the latest with something other than coins. Coins alone have a newer
 * day at weekends and on holidays, and would otherwise hide the last session's move.
 */
export const leading = (days: DayMove[]) => days.find((d) => d.rows.some((r) => !r.coin)) ?? days[0];
export const coinsOnly = (d: DayMove) => d.rows.every((r) => r.coin);
