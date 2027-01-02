import type { Quote, StockFacts } from '../prices/types.ts';
import type { Market } from './market.ts';
import type { BookAccount, BookChange, BookHolding } from './types.ts';

/**
 * Splits after the date of typed-in data. Nothing changes until the owner confirms. Pure.
 *
 * A confirmed split is marked at the end of the holding's id (`~2026-09-01`), so that it travels
 * with the holding, into copies too, and is never offered twice.
 */
export interface PendingSplit {
  broker: BookAccount['broker'];
  /** The holding's id */
  holding: string;
  name: string;
  code: string;
  /** The day of the latest split */
  date: string;
  /** 10 means one share became ten. Several splits are already multiplied together. */
  ratio: number;
  splits: { date: string; ratio: number }[];
}

const marker = /~(\d{4}-\d{2}-\d{2})$/;
const product = (splits: { ratio: number }[]) => splits.reduce((all, s) => all * s.ratio, 1);

/** The closes a price from then can be compared with: that day's for a day's closing price, or the last two before a moment. */
export function closesAt(on: string, points: StockFacts['points'] = []) {
  const until = points.filter((p) => p.date <= on.slice(0, 10)).slice(-2);
  const exact = on.length === 10 ? until.filter((p) => p.date === on) : [];
  return (exact.length ? exact : until).map((p) => p.close);
}

const dayAfter = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** What is known of a stock's splits, with closes adjusted for them */
type SplitInfo = Pick<StockFacts, 'splits'> & Partial<Pick<StockFacts, 'points' | 'previousClose'>>;
export interface SplitSource {
  get(code: string): SplitInfo | undefined;
}

/** From the year of prices where it was looked up, else from the month that comes with a price. */
export const splitsIn = (market: Pick<Market, 'facts' | 'quotes'>): SplitSource => ({
  get(code) {
    const quote = market.quotes.get(code);
    return market.facts.get(code) ?? (quote?.splits && { splits: quote.splits, points: quote.closes, previousClose: quote.previousClose });
  },
});

/** Whether the month that comes with a price reaches back to before the holding's numbers */
export const monthCovers = (account: BookAccount, quote: Quote | undefined) =>
  !!quote?.splits && !!quote.closes?.length && quote.closes[0].date < account.asOf.slice(0, 10);

/** Whether every split since the holding's numbers would be known */
export const splitsKnown = (account: BookAccount, code: string, market: Pick<Market, 'facts' | 'quotes'>) =>
  market.facts.has(code) || (account.source !== 'typed' && monthCovers(account, market.quotes.get(code)));

/** Every split the holding's numbers can't know about yet, typed in or not. */
function unseen(account: BookAccount, holding: BookHolding, source: SplitSource) {
  if (!holding.code) return [];
  const applied = (account.source === 'typed' && marker.exec(holding.id)?.[1]) || '';
  const asOf = account.asOf.slice(0, 10);
  const since = applied > asOf ? applied : asOf;
  const found = source.get(holding.code);
  const splits = (found?.splits ?? []).filter((s) => s.ratio > 0 && s.ratio !== 1);
  const later = splits.filter((s) => s.date > since);
  if (!found || account.source === 'typed' || holding.option || !holding.stated) return later;
  // Around the day of a split the date can't say whether the broker had counted it, but its price can
  const surely = splits.filter((s) => s.date > dayAfter(asOf, 1));
  const perhaps = splits.filter((s) => s.date >= dayAfter(asOf, -1) && s.date <= dayAfter(asOf, 1));
  const then = closesAt(holding.stated.on, found.points);
  const closes = (then.length ? then : [found.previousClose]).filter((c): c is number => !!c && c > 0);
  if (!perhaps.length || !closes.length || !(holding.stated.price > 0)) return later;
  const distance = (ratio: number) => Math.min(...closes.map((close) => Math.abs(Math.log(holding.stated!.price / (close * ratio)))));
  return distance(product(surely) * product(perhaps)) < distance(product(surely)) ? [...perhaps, ...surely] : surely;
}

/** What today's price times this is worth in the shares the holding still counts in. A broker's next answer makes it 1 again. */
export const oldShares = (account: BookAccount, holding: BookHolding, source: SplitSource) => product(unseen(account, holding, source));

export function splitsAfter(account: BookAccount, holding: BookHolding, facts: Map<string, StockFacts>) {
  if (account.source !== 'typed') return [];
  const splits = unseen(account, holding, facts).sort((a, b) => (a.date < b.date ? -1 : 1));
  // Contracts can only be adjusted this simply for whole numbers, and one answer covers every split before it
  const uneven = holding.option ? splits.findIndex((s) => !Number.isInteger(s.ratio)) : -1;
  return uneven < 0 ? splits : splits.slice(0, uneven);
}

export const pendingSplits = (accounts: BookAccount[], facts: Map<string, StockFacts>): PendingSplit[] =>
  accounts.flatMap((a) =>
    a.holdings.flatMap((h) => {
      const splits = splitsAfter(a, h, facts);
      if (!splits.length) return [];
      return [{ broker: a.broker, holding: h.id, name: h.name, code: h.code!, date: splits[splits.length - 1].date, ratio: product(splits), splits }];
    }),
  );

/**
 * A typed-in account after a change. Its date moves to today only when splits were looked up, because
 * splits before that date are never asked about again. Otherwise only the changed holding is marked as
 * right up to today, and the others keep waiting for an answer.
 */
export function typedAccount(
  account: Omit<BookAccount, 'source'>,
  change: { today: string; splitsChecked: boolean; changed?: string },
): BookAccount {
  if (change.splitsChecked) return { ...account, source: 'typed', asOf: change.today };
  return {
    ...account,
    source: 'typed',
    holdings: account.holdings.map((h) => (h.id === change.changed ? { ...h, id: `${h.id.replace(marker, '')}~${change.today}` } : h)),
  };
}

/** Marks a holding as right up to that day, so that earlier splits aren't asked about. */
const markedOn = (id: string, date: string) => `${id.replace(marker, '')}~${date}`;

/** A price already entered since a split is a new one for that split */
function statedAfter(holding: BookHolding, splits: PendingSplit['splits']): BookHolding['stated'] {
  const { stated } = holding;
  return stated && { ...stated, price: stated.price / product(splits.filter((s) => s.date > stated.on.slice(0, 10))) };
}

/**
 * The owner's number already counts the split. Quantity and purchases stay; only the price typed
 * before the split is brought up to it.
 */
export function keepSplit(account: BookAccount, pending: Pick<PendingSplit, 'holding' | 'date' | 'splits'>): BookAccount {
  return {
    ...account,
    holdings: account.holdings.map((h) =>
      h.id === pending.holding ? { ...h, id: markedOn(h.id, pending.date), stated: statedAfter(h, pending.splits) } : h,
    ),
  };
}

/** The account with a holding's splits applied, once the owner has confirmed. */
export function applySplit(account: BookAccount, pending: Pick<PendingSplit, 'holding' | 'date' | 'ratio' | 'splits'>): BookAccount {
  const { ratio, date, splits } = pending;
  return {
    ...account,
    holdings: account.holdings.map((h) => {
      if (h.id !== pending.holding) return h;
      return {
        ...h,
        id: markedOn(h.id, date),
        qty: h.qty * ratio,
        lots: h.lots.map((l) => ({ ...l, qty: l.qty * ratio, price: l.price / ratio })),
        option: h.option && { ...h.option, strike: h.option.strike / ratio },
        stated: statedAfter(h, splits),
      };
    }),
  };
}

/**
 * For `book.update`, once the owner has answered. A split already answered, or a holding since gone
 * or no longer typed in, changes nothing.
 */
const answerWith =
  (answer: (account: BookAccount, pending: PendingSplit) => BookAccount) =>
  (pending: PendingSplit) =>
  (account: BookAccount | null): BookChange | null =>
    account?.source === 'typed' && account.holdings.some((h) => h.id === pending.holding) ? { account: answer(account, pending) } : null;

export const splitChange = answerWith(applySplit);
export const keepChange = answerWith(keepSplit);
