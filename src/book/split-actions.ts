import { prices } from '@/prices';
import { book } from './current';
import { loadMarket } from './market';
import { keepChange, pendingSplits, splitChange, type PendingSplit } from './splits';
import type { BookAccount } from './types';

export type { PendingSplit } from './splits';

/** For the screens: splits waiting to be confirmed, of typed-in holdings. */
export const findSplits = async (): Promise<PendingSplit[]> => (await checkSplits()).pending;

/** `complete` is false when some stocks couldn't be looked up, so a split may be missing. */
export async function checkSplits(broker?: BookAccount['broker']): Promise<{ pending: PendingSplit[]; complete: boolean }> {
  const typed = (await book.accounts()).filter((a) => a.source === 'typed' && (!broker || a.broker === broker));
  if (!typed.length) return { pending: [], complete: true };
  const { facts, unreached } = await loadMarket(typed, 'USD', prices);
  return { pending: pendingSplits(typed, facts), complete: !unreached };
}

/** Call once the owner has confirmed. A split already applied, or a holding since gone, does nothing. */
export async function confirmSplit(pending: PendingSplit): Promise<void> {
  await book.update(pending.broker, splitChange(pending));
}

/** The owner says their number is already right: saved, and not asked again. */
export async function keepShares(pending: PendingSplit): Promise<void> {
  await book.update(pending.broker, keepChange(pending));
}
