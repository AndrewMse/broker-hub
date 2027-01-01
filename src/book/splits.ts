import type { StockFacts } from '../prices/types.ts';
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

/** Every split the holding's numbers can't know about yet, typed in or not. */
function unseen(account: BookAccount, holding: BookHolding, facts: Map<string, StockFacts>) {
  if (!holding.code) return [];
  const applied = (account.source === 'typed' && marker.exec(holding.id)?.[1]) || '';
  const asOf = account.asOf.slice(0, 10);
  const since = applied > asOf ? applied : asOf;
  return (facts.get(holding.code)?.splits ?? []).filter((s) => s.date > since && s.ratio > 0 && s.ratio !== 1);
}

/** What today's price times this is worth in the shares the holding still counts in. A broker's next answer makes it 1 again. */
export const oldShares = (account: BookAccount, holding: BookHolding, facts: Map<string, StockFacts>) => product(unseen(account, holding, facts));

export function splitsAfter(account: BookAccount, holding: BookHolding, facts: Map<string, StockFacts>) {
  if (account.source !== 'typed') return [];
  return (
    unseen(account, holding, facts)
      // Contracts can only be adjusted this simply for a whole number
      .filter((s) => !holding.option || Number.isInteger(s.ratio))
      .sort((a, b) => (a.date < b.date ? -1 : 1))
  );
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
