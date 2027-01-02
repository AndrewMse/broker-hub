import type { TaxTrade } from './trades.ts';

/**
 * Assigned and exercised options. Interactive Brokers gives the option itself a result of 0 and puts its
 * premium into the result of the shares. Here it goes into the cost of the shares bought, or the price
 * of the shares sold, so that it counts once. Pure.
 */

export interface Premium {
  /** The shares it went into, as `broker|holding` */
  shares: string;
  on: string;
  /** Days the premium was received or paid. Empty when not known. */
  opened: string[];
  /** The shares were sold by it, rather than bought */
  sold: boolean;
}

export interface Premiums {
  /** What to add to the result of these share trades: received is positive */
  added: Map<TaxTrade, number>;
  /** Shares whose option can't be tied to them: only the broker's own result has the premium in it */
  loose: Set<string>;
  premiums: Premium[];
  /** Options that ended for a price of nought, with no code for how, when no money was left in them: they came out even */
  even: Set<TaxTrade>;
  /** Assigned options whose shares aren't in the history, so nothing has their premium */
  alone: TaxTrade[];
}

const tiny = 1e-6;
const dayOf = (t: TaxTrade) => t.at.slice(0, 10);
const keyOf = (t: TaxTrade) => `${t.broker}|${t.holding}`;
const isOption = (t: TaxTrade) => t.form === 'option' || !!t.option;
/** Whether the trade comes from an assigned or exercised option */
export const delivered = (t: TaxTrade) => t.how === 'assigned' || t.how === 'exercised';
/** Bought and sold on one day with nothing to tell which came first */
export const sameMoment = (a: TaxTrade, b: TaxTrade) => dayOf(a) === dayOf(b) && (a.at === b.at || a.at.length === 10 || b.at.length === 10);

interface Event {
  trade: TaxTrade;
  /** Null when the option's own history doesn't say */
  premium: number | null;
  opened: string[];
}

/** The assignments of one option, with the premium left in the contracts they closed, oldest first */
function eventsOf(group: TaxTrade[], whole: boolean, even: Set<TaxTrade>): Event[] {
  const events: Event[] = [];
  // `money`: the same as `each`, on the usual 100 shares when the option's size isn't known
  const open: { qty: number; each: number | null; money: number; on: string }[] = [];
  const ordered = [...group].sort((a, b) => a.at.localeCompare(b.at) || Number(delivered(a)) - Number(delivered(b)) || Number(a.price === 0) - Number(b.price === 0));
  const unclear = ordered.some((t, i) => i > 0 && !delivered(t) && t.price !== 0 && Math.sign(t.qty) !== Math.sign(ordered[i - 1].qty) && sameMoment(t, ordered[i - 1]));
  for (const t of ordered) {
    const size = t.option?.multiplier ?? null;
    const closed: typeof open = [];
    let left = Math.abs(t.qty);
    while (left > tiny && open.length && Math.sign(open[0].qty) !== Math.sign(t.qty)) {
      const part = Math.min(left, Math.abs(open[0].qty));
      closed.push({ ...open[0], qty: part });
      left -= part;
      open[0].qty -= Math.sign(open[0].qty) * part;
      if (Math.abs(open[0].qty) <= tiny) open.shift();
    }
    // Without a code for how it ended, a price and a result of nought are an assignment, whose premium went
    // into the shares
    if (delivered(t) || (!t.how && t.price === 0 && t.realized === 0)) {
      // With a result of its own, the premium is counted there
      if (t.realized) continue;
      if (!t.how && closed.length && left <= tiny && Math.abs(closed.reduce((s, c) => s + c.qty * c.money, 0) - (t.fee ?? 0)) <= 0.005) {
        even.add(t);
        continue;
      }
      const known = whole && !unclear && left <= tiny && t.fee !== null && t.realized === 0 && closed.every((c) => c.each !== null);
      events.push({ trade: t, premium: known ? closed.reduce((s, c) => s + c.qty * c.each!, 0) - t.fee! : null, opened: [...new Set(closed.map((c) => c.on))] });
      continue;
    }
    if (left > tiny) {
      // Money in for one contract, after its fee
      const money = -Math.sign(t.qty) * t.price * (size ?? 100) - (t.fee ?? NaN) / Math.abs(t.qty);
      open.push({ qty: Math.sign(t.qty) * left, each: size === null || t.fee === null ? null : money, money, on: dayOf(t) });
    }
  }
  return events;
}

/** `whole`: whether a broker's history is there without a hole from a day on. `doubtful`: things with trades to check. */
export function premiumsOf(trades: TaxTrade[], whole: (broker: TaxTrade['broker'], from: string) => boolean, doubtful: Set<string>): Premiums {
  const out: Premiums = { added: new Map(), loose: new Set(), premiums: [], even: new Set(), alone: [] };
  const groups = new Map<string, TaxTrade[]>();
  const shares = new Map<string, TaxTrade[]>();
  for (const t of trades) {
    if (t.broker !== 'ibkr') continue;
    const into = isOption(t) ? groups : shares;
    const key = isOption(t) ? t.holding : dayOf(t);
    into.set(key, [...(into.get(key) ?? []), t]);
  }

  /** Assignments on one day at one price deliver their shares together */
  const together = new Map<string, Event[]>();
  const tied = new Set<TaxTrade>();
  for (const group of groups.values()) {
    const first = group.map(dayOf).sort()[0];
    for (const event of eventsOf(group, whole('ibkr', first) && !doubtful.has(group[0].holding), out.even)) {
      const { trade } = event;
      const o = trade.option;
      if (o?.underlying) {
        const key = [o.underlying, dayOf(trade), o.strike, Math.sign(o.kind === 'put' ? trade.qty : -trade.qty)].join('|');
        together.set(key, [...(together.get(key) ?? []), event]);
        continue;
      }
      // Without its shares' number, every trade of that day that could be them stays on the broker's own result
      const maybe = (shares.get(dayOf(trade)) ?? []).filter((s) => {
        const times = Math.abs(s.qty / trade.qty);
        return s.currency === trade.currency && s.form !== 'cfd' && s.form !== 'crypto' && (delivered(s) || (!s.how && times >= 1 - tiny && Math.abs(times - Math.round(times)) <= tiny));
      });
      const sure = maybe.filter(delivered);
      const found = sure.length ? sure : maybe;
      if (!found.length) out.alone.push(trade);
      for (const s of found) {
        tied.add(s);
        out.loose.add(keyOf(s));
        out.premiums.push({ shares: keyOf(s), on: dayOf(trade), opened: event.opened, sold: s.qty < 0 });
      }
    }
  }

  for (const events of together.values()) {
    const { trade } = events[0];
    const o = trade.option!;
    const sign = Math.sign(o.kind === 'put' ? trade.qty : -trade.qty);
    const sameDay = (shares.get(dayOf(trade)) ?? []).filter((s) => s.holding === o.underlying && Math.sign(s.qty) === sign);
    const atStrike = sameDay.filter((s) => (!s.how || delivered(s)) && Math.abs(s.price - o.strike) <= 1e-4 * Math.max(1, o.strike));
    const sure = atStrike.filter(delivered);
    const found = sure.length ? sure : atStrike;
    const count = found.reduce((n, s) => n + Math.abs(s.qty), 0);
    const expected = events.reduce((n, e) => n + Math.abs(e.trade.qty) * e.trade.option!.multiplier, 0);
    const key = `ibkr|${o.underlying}`;
    for (const s of found) tied.add(s);
    if (!sameDay.length) {
      out.alone.push(...events.map((e) => e.trade));
      continue;
    }
    out.premiums.push({ shares: key, on: dayOf(trade), opened: [...new Set(events.flatMap((e) => e.opened))], sold: sign < 0 });
    if (Math.abs(count - expected) > tiny || events.some((e) => e.premium === null)) {
      out.loose.add(key);
      continue;
    }
    const total = events.reduce((s, e) => s + e.premium!, 0);
    for (const s of found) out.added.set(s, (total * Math.abs(s.qty)) / count);
  }

  for (const list of shares.values()) {
    for (const s of list) {
      if (!delivered(s) || tied.has(s)) continue;
      out.loose.add(keyOf(s));
      out.premiums.push({ shares: keyOf(s), on: dayOf(s), opened: [], sold: s.qty < 0 });
    }
  }
  return out;
}
