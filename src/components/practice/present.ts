/** What the practice page says, worked out from `practice.view()`. Pure. */
import type { Instrument, OrderInput, PracticeOrder, PracticeView, PositionView, RollView, Side } from '../../practice/index.ts';
import { endWorth } from '../../practice/book.ts';
import { perShareText } from '../../practice/instruments.ts';

const query = (values: Record<string, string>) => new URLSearchParams(values).toString();

const option = (i: Extract<Instrument, { kind: 'option' }>) => ({
  symbol: i.symbol,
  right: i.right,
  strike: String(i.strike),
  expiry: i.expiry,
});

/** The order page for this share or option; `close` is closing or buying back. */
export function orderHref(i: Instrument | null, how: { close?: boolean; side?: Side } = {}) {
  if (!i) return '/practice/order';
  const values: Record<string, string> = i.kind === 'share' ? { symbol: i.symbol } : { ...option(i), kind: 'option' };
  if (how.side) values.side = how.side;
  if (how.close) values.close = '1';
  return `/practice/order?${query(values)}`;
}

/** A new roll of a sold option, or one to carry on. */
export const rollHref = (from: Extract<Instrument, { kind: 'option' }> | string) =>
  `/practice/roll?${query(typeof from === 'string' ? { id: from } : option(from))}`;

/** Nothing bought or sold yet, and nothing on its way. */
export const isEmpty = (v: Pick<PracticeView, 'fills' | 'positions' | 'waiting' | 'unfinished' | 'rolls'>) =>
  !v.fills.length && !v.positions.length && !v.waiting.length && !v.unfinished.length && !v.rolls.length;

/** What has no price now, by name: why a total is unknown, or a waiting order's price. */
export function unpriced(v: { positions: Pick<PositionView, 'name' | 'price' | 'waitingForClose'>[] }) {
  return v.positions.filter((p) => p.price === null && !p.waitingForClose).map((p) => p.name);
}

export function missingNote(v: { positions: Pick<PositionView, 'name' | 'price' | 'waitingForClose'>[] }) {
  const names = unpriced(v);
  const waiting = v.positions.filter((p) => p.waitingForClose).map((p) => p.name);
  const why = [
    ...(names.length ? [`there is no price now for ${names.join('; ')}`] : []),
    ...(waiting.length ? [`the closing price isn’t known yet for ${waiting.join('; ')}, which expired`] : []),
  ];
  return why.length ? `Unknown, because ${why.join(', and ')}.` : null;
}

/** The result since the start as a fraction of the starting money. */
export function resultFraction(v: Pick<PracticeView, 'result' | 'startingCash'>) {
  if (v.result === null || !(v.startingCash > 0)) return null;
  const fraction = v.result / v.startingCash;
  // Too small to show at two decimals: no "-0.00%"
  return Math.abs(fraction) < 0.00005 ? 0 : fraction;
}

/** Everything but the sold options, which have their own list. */
export const heldPositions = (v: Pick<PracticeView, 'positions'>) =>
  v.positions.filter((p) => !(p.instrument.kind === 'option' && p.qty < 0));

/** A position opened again right after it was closed: where the two stand together. */
export function reopenedFigures(p: Pick<PositionView, 'reopened' | 'unrealized' | 'qty'>) {
  const r = p.reopened;
  if (!r) return null;
  return {
    closedAt: r.closedAt,
    closedResult: r.closedResult,
    together: p.unrealized === null ? null : r.bankedResult + p.unrealized,
    breakEven: r.breakEven,
    /** Said when there is no price that evens the two out */
    noBreakEven: r.breakEven !== null ? null : p.qty > 0 ? 'You are ahead at any price.' : 'No price gets you even.',
  };
}

/** The account over time for the chart; null with fewer than two days. */
export function chartSeries(history: PracticeView['history']) {
  if (history.length < 2) return null;
  const t = history.map((d) => Date.parse(`${d.day}T12:00:00Z`));
  const first = history[0];
  const last = history[history.length - 1];
  return {
    series: { t, v: history.map((d) => d.total), volume: history.map(() => 0) },
    range: (t[t.length - 1] - t[0] > 92 * 86_400_000 ? '1Y' : '1M') as '1Y' | '1M',
    from: first.day,
    to: last.day,
    change: last.total - first.total,
  };
}

/** Confirmed orders that never ran. A roll's own are carried on from the roll. */
export function looseOrders(v: { unfinished: PracticeOrder[]; rolls: RollView[] }) {
  const ofRolls = new Set(v.rolls.flatMap((r) => [r.roll.buyId, r.roll.sell.id]));
  return v.unfinished.filter((o) => !ofRolls.has(o.id));
}

export const asInput = (o: PracticeOrder): OrderInput => ({
  id: o.id,
  instrument: o.instrument,
  side: o.side,
  qty: o.qty,
  limit: o.limit,
  closeOnly: o.closeOnly,
  seenPrice: o.seenPrice,
  reason: o.reason,
});

export interface FrozenStock {
  symbol: string;
  positions: PositionView[];
}

export function frozenStocks(v: Pick<PracticeView, 'positions'>): FrozenStock[] {
  const by = new Map<string, PositionView[]>();
  for (const p of v.positions) {
    // One that has also stopped trading has no latest price: it is closed at the last known one
    if (p.frozen && !p.stopped) by.set(p.instrument.symbol, [...(by.get(p.instrument.symbol) ?? []), p]);
  }
  return [...by].map(([symbol, positions]) => ({ symbol, positions }));
}

const moneyText = (n: number) => `$${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const plural = (n: number, word: string) => `${Number(n.toFixed(4))} ${word}${n === 1 ? '' : 's'}`;

/** What closing a frozen stock will do, for the confirmation. */
export function closeFrozenText({ symbol, positions }: FrozenStock) {
  const parts = positions.map((p) => {
    const what = p.instrument.kind === 'share' ? `${plural(Math.abs(p.qty), 'share')} of ${p.name}` : `${plural(Math.abs(p.qty), 'contract')} of ${p.name}`;
    return `${p.qty > 0 ? 'Sells' : 'Buys back'} ${what}.`;
  });
  return `${parts.join(' ')} Each is closed at the latest price, with no fee. Waiting orders on ${symbol} are cancelled. This can’t be undone.`;
}

/** What settling an expired option by hand will do, for the confirmation. `day` is the close's, ready to show. */
export function settleText(p: Pick<PositionView, 'name' | 'qty' | 'instrument' | 'byHand'>, day: string) {
  const i = p.instrument;
  const h = p.byHand;
  if (!h || i.kind !== 'option') return '';
  const count = Math.abs(p.qty);
  const shares = 100 * count;
  const many = plural(shares, `${i.symbol} share`);
  const then = h.assigned
    ? i.right === 'put'
      ? `You buy ${many} at ${perShareText(i.strike)} each, ${moneyText(shares * i.strike)} in all.`
      : `You sell ${many} at ${perShareText(i.strike)} each, ${moneyText(shares * i.strike)} in all.`
    : h.price > 0
      ? `You ${p.qty > 0 ? 'are paid' : 'pay'} ${moneyText(h.price * shares)}, ${perShareText(h.price)} a share.`
      : p.qty > 0
        ? 'It ends worth nothing and you lose what you paid.'
        : 'It ends and you keep what you were paid.';
  const at = h.stopped
    ? `at ${i.symbol}’s last known price, ${perShareText(h.close)}, from ${day}`
    : `as if ${i.symbol} had closed at ${perShareText(h.close)}, its close on ${day}`;
  return `${plural(count, 'contract')} of ${p.name} will be settled ${at}. ${then} There is no fee. This can’t be undone.`;
}

/** Stocks that stopped trading, each with everything held of it and the last price. */
export function stoppedStocks(v: Pick<PracticeView, 'positions'>) {
  const by = new Map<string, { symbol: string; last: NonNullable<PositionView['stopped']>; positions: PositionView[] }>();
  for (const p of v.positions) {
    if (!p.stopped) continue;
    const found = by.get(p.instrument.symbol) ?? { symbol: p.instrument.symbol, last: p.stopped, positions: [] };
    found.positions.push(p);
    by.set(p.instrument.symbol, found);
  }
  return [...by.values()];
}

export type StoppedStock = ReturnType<typeof stoppedStocks>[number];

/** What closing a stopped stock will do. `day` is the last price's, ready to show. */
export function closeStoppedText({ symbol, last, positions }: StoppedStock, day: string) {
  const parts = positions.map((p) => {
    const i = p.instrument;
    const count = Math.abs(p.qty);
    const what = `${p.qty > 0 ? 'Sells' : 'Buys back'} ${plural(count, i.kind === 'share' ? 'share' : 'contract')} of ${p.name}`;
    if (i.kind === 'share') return `${what}.`;
    // An option can cost or bring far more than its shares
    const worth = endWorth(i, last.price);
    return worth > 0 ? `${what}: you ${p.qty > 0 ? 'are paid' : 'pay'} ${moneyText(worth * 100 * count)}, ${perShareText(worth)} a share.` : `${what} for nothing.`;
  });
  const options = positions.some((p) => p.instrument.kind === 'option') ? ' Options are closed at what that price makes them worth, with nothing for time left.' : '';
  const at = last.worthless
    ? `${symbol} is priced at less than $0.0001 a share, so it is closed at nothing.`
    : `${symbol} is closed at its last known price, ${perShareText(last.price)} a share, from ${day}.`;
  return `${parts.join(' ')} ${at}${options} There is no fee. Waiting orders on ${symbol} are cancelled. This can’t be undone.`;
}

/** Practice trading has US shares and funds priced in dollars. */
export const canPractise = (l: { currency: string | null; timezone: string | null; type: string }) =>
  l.currency === 'USD' && l.timezone === 'America/New_York' && (l.type === 'stock' || l.type === 'etf');

/** "Buy back 2 contracts of AAPL $180 put, 15 Jan 2027", worded as on the order page. `name` is `instrumentName`. */
export function orderTitle(o: Pick<PracticeOrder, 'instrument' | 'side' | 'qty' | 'closeOnly'>, name: string) {
  const option = o.instrument.kind === 'option';
  const verb = o.side === 'sell' ? 'Sell' : o.closeOnly && option ? 'Buy back' : 'Buy';
  return `${verb} ${plural(o.qty, option ? 'contract' : 'share')} of ${name}`;
}
