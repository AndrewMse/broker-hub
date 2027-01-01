import type { BrokerId } from '../api/types.ts';
import { groupKeys } from '../book/groups.ts';
import type { Market } from '../book/market.ts';
import { symbolOf } from '../book/portfolio.ts';
import { splitsAfter } from '../book/splits.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import type { StockFacts } from '../prices/types.ts';
import { inZone } from '../prices/parse.ts';
import type { DayMove, Known, Left, Moves, Row, Why } from './types.ts';

/** How much each holding moved the total since the close before its latest price. Pure. */

/** As in `book/value.ts`: a connected broker's price this far from Yahoo's is for something else, or split since */
const furthest = 0.5;

export function knownFrom(facts: StockFacts): Known {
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
}

function effectOf(account: BookAccount, h: BookHolding, known: Known | undefined, facts: Market['facts']): Effect | Why {
  if (!known) return 'noPrice';
  if (known.currency !== h.currency) return 'currency';
  const day = inZone(Date.parse(known.at) / 1000, known.timezone).date;
  // Any split since that close leaves the two prices, or the number of shares, counting different things
  if (known.splits.some((s) => s.ratio !== 1 && s.date > (known.previousDay ?? dayBefore(day)))) return 'split';
  // A typed split still waiting for an answer: the shares are the old ones, so the prices must be too
  const ratio = splitsAfter(account, h, facts).reduce((all, s) => all * s.ratio, 1);
  const price = known.price * ratio;
  const previous = known.previousClose ? known.previousClose * ratio : null;
  if (account.source !== 'typed' && h.stated?.price && Math.abs(price / h.stated.price - 1) > furthest) return 'mismatch';

  const since = known.previousDay ?? dayBefore(day);
  const complete = h.lots.length > 0 && Math.abs(h.lots.reduce((s, l) => s + l.qty, 0) - h.qty) <= 1e-6 * Math.max(1, Math.abs(h.qty));
  const recent = h.lots.filter((l) => l.boughtOn !== null && l.boughtOn > since);
  // Which purchases are still held can only be told when they add up to what is held
  const placed = complete ? recent.filter((l) => l.price > 0 || l.boughtOn! > day) : [];
  const held = placed.filter((l) => l.boughtOn! <= day);
  const after = placed.filter((l) => l.boughtOn! > day);
  if (after.length && after.reduce((s, l) => s + l.qty, 0) === h.qty) return 'boughtSince';

  const before = h.qty - placed.reduce((s, l) => s + l.qty, 0);
  const rest = Math.abs(before) > 1e-9 * Math.max(1, Math.abs(h.qty)) ? before : 0;
  if (rest && previous === null) return 'noPrevious';
  const amount = (rest ? rest * (price - previous!) : 0) + held.reduce((s, l) => s + l.qty * (price - l.price), 0);
  return {
    amount,
    change: previous === null ? null : price / previous - 1,
    day,
    bought: held.length > 0,
    unplaced: recent.length > placed.length,
    coin: known.coin,
  };
}

const biggest = (a: Row, b: Row) => Math.abs(b.amount) - Math.abs(a.amount) || a.name.localeCompare(b.name);
const withBroker = (list: BrokerId[], broker: BrokerId) => (list.includes(broker) ? list : [...list, broker]);

/** `rates` is what one unit of each currency is worth in the currency asked for. */
export function movesOf(accounts: BookAccount[], known: Map<string, Known>, rates: Map<string, number>): Moves {
  const holdings = accounts.flatMap((a) => a.holdings);
  const key = groupKeys(holdings);
  // What `splitsAfter` reads
  const facts = new Map([...known].map(([code, k]) => [code, { splits: k.splits } as StockFacts]));
  const days = new Map<string, Map<string, Row>>();
  const left = new Map<string, Left>();
  let options = 0;

  for (const account of accounts) {
    for (const h of account.holdings) {
      if (h.option) {
        options += 1;
        continue;
      }
      const effect = effectOf(account, h, h.code ? known.get(h.code) : undefined, facts);
      const rate = rates.get(h.currency);
      const why = typeof effect === 'string' ? effect : rate === undefined ? 'noRate' : null;
      if (why) {
        const id = `${key(h)}:${why}`;
        const old = left.get(id);
        left.set(id, { id, name: old?.name ?? h.name, brokers: withBroker(old?.brokers ?? [], h.broker), why });
        continue;
      }
      const e = effect as Effect;
      const rows = days.get(e.day) ?? new Map<string, Row>();
      days.set(e.day, rows);
      const id = key(h);
      const old = rows.get(id);
      rows.set(id, {
        id,
        symbol: old?.symbol ?? symbolOf(h.code, h.name),
        name: old?.name ?? h.name,
        brokers: withBroker(old?.brokers ?? [], h.broker),
        amount: (old?.amount ?? 0) + e.amount * rate!,
        change: !old ? e.change : old.change !== null && e.change !== null && Math.abs(old.change - e.change) < 1e-9 ? old.change : null,
        bought: e.bought || !!old?.bought,
        unplaced: e.unplaced || !!old?.unplaced,
        coin: e.coin,
      });
    }
  }

  const list: DayMove[] = [...days]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, rows]) => {
      const sorted = [...rows.values()].sort(biggest);
      return { day, total: sorted.reduce((s, r) => s + r.amount, 0), rows: sorted };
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
