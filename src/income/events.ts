import type { BrokerId } from '../api/types.ts';
import { calendarDay } from '../book/answers/option-dates.ts';
import { withoutCancelled } from '../book/cancelled.ts';
import type { BookAccount, BookHolding, BookTrade, TradeOption } from '../book/types.ts';
import { exchangeDay } from '../tax/dates.ts';
import { countedTrades } from '../tax/trades.ts';

/**
 * Option trades grouped by the stock they are on, one stock per broker and currency. Pure.
 * A result is the broker's own figure (after fees on both sides). It is never worked out from guesses.
 * When an option is assigned, Interactive Brokers puts its money into the price of the shares and
 * gives the option no result of its own, so nothing is counted twice here.
 */

export type What = 'sold' | 'bought' | 'boughtBack' | 'soldBack' | 'expired' | 'assigned' | 'exercised' | 'ended' | 'unknown';

export interface OptionEvent {
  id: string;
  /** New York day of the trade, or of the expiry it books */
  on: string;
  what: What;
  /** Closed and another of the same sort sold that day */
  roll: boolean;
  option: TradeOption | null;
  /** Contracts, negative when sold */
  qty: number;
  /** Per share */
  price: number;
  /** 0 for opening a position. Null when the broker doesn't give it. */
  result: number | null;
  /** Money in or out at the trade, after fees. Null without the contract size or the fee. */
  cash: number | null;
  feeUnknown: boolean;
}

export interface ShareEvent {
  id: string;
  on: string;
  qty: number;
  price: number;
  how: BookTrade['how'] | null;
}

export interface OpenSold {
  id: string;
  name: string;
  right: 'put' | 'call';
  strike: number;
  expiry: string;
  /** Positive */
  contracts: number;
  /** What selling it brought in, after fees */
  received: number | null;
  /** What buying it back would cost at the broker's price */
  backCost: number | null;
  markOn: string | null;
}

export interface SharesHeld {
  qty: number;
  /** Per share, fees included */
  paid: number | null;
  /** When the oldest of the shares still held were bought */
  since: string | null;
  /** That purchase is among the trades, so the history reaches back far enough */
  covered: boolean;
}

export interface OptionStock {
  key: string;
  broker: BrokerId;
  currency: string;
  /** "" when the trades don't say which stock */
  name: string;
  code: string | null;
  shares: SharesHeld | null;
  options: OptionEvent[];
  stockTrades: ShareEvent[];
  open: OpenSold[];
}

export interface OptionBook {
  stocks: OptionStock[];
  /** The first trade on record at a broker with options, null without any */
  from: string | null;
  /** The oldest date among those brokers' data */
  asOf: string | null;
  /** In plain words, what can't be shown for some account */
  notes: string[];
}

const tradeDay = (at: string) => exchangeDay(at, 'America/New_York');
const tiny = 1e-6;
const isShares = (h: BookHolding) => h.form === 'share' || h.form === 'etf';

function classify(t: BookTrade): { what: What; result: number | null } {
  if (t.how === undefined && t.price > 0) {
    // Nought is an opening trade: there is no result yet
    if (t.realized === 0) return { what: t.qty < 0 ? 'sold' : 'bought', result: 0 };
    if (t.realized === null) return { what: 'unknown', result: null };
  }
  const what: What = t.how ?? (t.price === 0 ? 'ended' : t.qty > 0 ? 'boughtBack' : 'soldBack');
  return { what, result: t.realized };
}

function shareFacts(held: BookHolding[], trades: BookTrade[]): SharesHeld | null {
  const qty = held.reduce((s, h) => s + h.qty, 0);
  if (!(qty > tiny)) return null;
  const lots = held.flatMap((h) => h.lots);
  const complete = Math.abs(lots.reduce((s, l) => s + l.qty, 0) - qty) <= tiny * Math.max(1, qty) && lots.length > 0;
  const since = complete && lots.every((l) => l.boughtOn) ? lots.map((l) => l.boughtOn!).sort()[0] : null;
  return {
    qty,
    paid: complete ? lots.reduce((s, l) => s + l.qty * l.price, 0) / qty : null,
    since,
    covered: since !== null && trades.some((t) => t.qty > 0 && tradeDay(t.at) <= since),
  };
}

function openSold(h: BookHolding, today: string): OpenSold[] {
  const o = h.option;
  if (!o || !(h.qty < 0) || o.expiry < today) return [];
  const covered = h.lots.length > 0 && Math.abs(h.lots.reduce((s, l) => s + l.qty, 0) - h.qty) <= tiny;
  return [{
    id: h.id,
    name: h.name,
    right: o.kind,
    strike: o.strike,
    expiry: o.expiry,
    contracts: -h.qty,
    received: covered ? -h.lots.reduce((s, l) => s + l.qty * l.price, 0) * o.multiplier : null,
    backCost: h.stated ? -h.qty * h.stated.price * o.multiplier : null,
    markOn: h.stated?.on ?? null,
  }];
}

function notesFor(accounts: BookAccount[], trades: BookTrade[]) {
  const notes: string[] = [];
  const traded = (broker: BrokerId) => trades.some((t) => t.broker === broker);
  for (const a of accounts) {
    if (a.broker === 'etoro') notes.push('eToro has no options, so it has no option income.');
    else if (a.source === 'typed' && !traded(a.broker)) {
      notes.push(`${a.broker === 'xtb' ? 'XTB' : 'Interactive Brokers'} is typed in, so there are no trades to read.`);
    }
  }
  if (!accounts.some((a) => a.broker === 'ibkr')) notes.push('Option trades are read from Interactive Brokers. Connect it to see them.');
  return notes;
}

export function optionBook(accounts: BookAccount[], allTrades: BookTrade[], now: Date): OptionBook {
  const today = calendarDay(now, 'America/New_York');
  const trades = countedTrades(withoutCancelled(allTrades));
  const holdings = accounts.flatMap((a) => a.holdings);
  const holdingOf = new Map(holdings.map((h) => [`${h.broker}|${h.id}`, h]));

  const termsOf = (t: BookTrade): TradeOption | null => {
    if (t.option) return t.option;
    const h = holdingOf.get(`${t.broker}|${t.holding}`);
    return h?.option ? { underlying: null, code: h.code, symbol: null, ...h.option } : null;
  };
  const isOption = (t: BookTrade) => t.form === 'option' || t.option !== undefined || holdingOf.get(`${t.broker}|${t.holding}`)?.option != null;

  // One name for each stock, whether a trade gives its id, its code or only its symbol
  const ids = new Map<string, string>();
  const learn = (broker: BrokerId, currency: string, code: string | null, id: string | null) => {
    if (code && id) ids.set(`${broker}|${currency}|${code}`, id);
  };
  for (const h of holdings) if (isShares(h)) learn(h.broker, h.currency, h.code, h.id);
  for (const t of trades) if (t.option) learn(t.broker, t.currency, t.option.code, t.option.underlying);
  const keyOf = (broker: BrokerId, currency: string, o: { underlying: string | null; code: string | null; symbol: string | null } | null) => {
    const id = o && (o.underlying ?? (o.code ? (ids.get(`${broker}|${currency}|${o.code}`) ?? o.code) : o.symbol));
    return `${broker}|${currency}|${id ?? ''}`;
  };

  const stocks = new Map<string, OptionStock>();
  const stock = (broker: BrokerId, currency: string, o: TradeOption | { underlying: string | null; code: string | null; symbol: string | null } | null) => {
    const key = keyOf(broker, currency, o);
    const found = stocks.get(key) ?? { key, broker, currency, name: '', code: null, shares: null, options: [], stockTrades: [], open: [] };
    found.code ??= o?.code ?? null;
    if (!found.name) found.name = o?.symbol ?? o?.code ?? '';
    stocks.set(key, found);
    return found;
  };

  for (const t of trades.filter(isOption)) {
    const option = termsOf(t);
    const { what, result } = classify(t);
    const day = tradeDay(t.at);
    // An expiry booked after the weekend still belongs to the expiry day
    const on = (what === 'expired' || what === 'ended') && option && day > option.expiry ? option.expiry : day;
    stock(t.broker, t.currency, option).options.push({
      id: `${t.broker}:${t.id}`,
      on,
      what,
      roll: false,
      option,
      qty: t.qty,
      price: t.price,
      result,
      cash: option && t.fee !== null ? -t.qty * t.price * option.multiplier - t.fee : null,
      feeUnknown: t.fee === null,
    });
  }
  for (const a of accounts) {
    for (const h of a.holdings) {
      const open = openSold(h, today);
      if (open.length) stock(a.broker, h.currency, { underlying: null, code: h.code, symbol: null }).open.push(...open);
    }
  }

  for (const s of stocks.values()) {
    const id = s.key.split('|')[2];
    if (!id) continue;
    const held = holdings.filter((h) => h.broker === s.broker && h.currency === s.currency && isShares(h) && (h.id === id || (s.code !== null && h.code === s.code)));
    const heldIds = new Set([id, ...held.map((h) => h.id)]);
    const mine = trades.filter((t) => t.broker === s.broker && t.currency === s.currency && !isOption(t) && heldIds.has(t.holding));
    if (held.length) {
      s.name = held[0].name;
      s.code ??= held[0].code;
    }
    s.shares = shareFacts(held, mine);
    s.stockTrades = mine.map((t) => ({ id: `${t.broker}:${t.id}`, on: tradeDay(t.at), qty: t.qty, price: t.price, how: t.how ?? null }));

    const sort = (x: { on: string; id: string }, y: { on: string; id: string }) => x.on.localeCompare(y.on) || x.id.localeCompare(y.id);
    s.options.sort(sort);
    s.stockTrades.sort(sort);
    // A roll: bought back, and another of the same sort sold the same day
    for (const back of s.options.filter((e) => e.what === 'boughtBack' && e.option)) {
      const next = s.options.filter((e) => e.what === 'sold' && e.on === back.on && e.option?.kind === back.option!.kind);
      if (!next.length) continue;
      back.roll = true;
      for (const e of next) e.roll = true;
    }
  }

  const brokers = new Set([...stocks.values()].map((s) => s.broker));
  const days = trades.filter((t) => brokers.has(t.broker)).map((t) => tradeDay(t.at)).sort();
  const dates = accounts.filter((a) => brokers.has(a.broker)).map((a) => a.asOf.slice(0, 10)).sort();
  return {
    stocks: [...stocks.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)),
    from: days[0] ?? null,
    asOf: dates[0] ?? null,
    notes: notesFor(accounts, trades),
  };
}
