import type { BookTrade } from './types.ts';

/** A broker's line that takes an earlier trade back. */
export const isCancel = (t: Pick<BookTrade, 'id'>) => t.id.endsWith(':cancel');

/** Where a trade came from: a statement file and the connection can both list it. */
const fromFile = (t: BookTrade) => t.id.startsWith('csv:');
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6;

/**
 * The trades without the cancelled ones: each cancellation goes together with the latest trade it
 * undoes. A cancellation whose trade isn't there stays, since only the broker knows what it changed.
 * Pure.
 */
export function withoutCancelled<T extends BookTrade>(trades: T[]): T[] {
  const gone = new Set<T>();
  for (const cancel of trades.filter(isCancel)) {
    const undone = trades
      .filter(
        (t) =>
          !isCancel(t) && !gone.has(t) && t.broker === cancel.broker && t.holding === cancel.holding && t.currency === cancel.currency &&
          fromFile(t) === fromFile(cancel) && near(t.qty, -cancel.qty) && near(t.price, cancel.price) && t.at.slice(0, 10) <= cancel.at.slice(0, 10),
      )
      .sort((a, b) => b.at.localeCompare(a.at))[0];
    if (undone) gone.add(undone).add(cancel);
  }
  return gone.size ? trades.filter((t) => !gone.has(t)) : trades;
}
