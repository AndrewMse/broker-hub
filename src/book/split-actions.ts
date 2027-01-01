import { prices } from '@/prices';
import { book } from './current';
import { loadMarket } from './market';
import { applySplit, pendingSplits, type PendingSplit } from './splits';

export type { PendingSplit } from './splits';

/** For the screens: splits waiting to be confirmed, of typed-in holdings. */
export async function findSplits(): Promise<PendingSplit[]> {
  const typed = (await book.accounts()).filter((a) => a.source === 'typed');
  if (!typed.length) return [];
  const { facts } = await loadMarket(typed, 'USD', prices);
  return pendingSplits(typed, facts);
}

/** Call once the owner has confirmed. A split already applied, or a holding since gone, does nothing. */
export async function confirmSplit(pending: PendingSplit): Promise<void> {
  const account = (await book.accounts()).find((a) => a.broker === pending.broker);
  if (!account || account.source !== 'typed' || !account.holdings.some((h) => h.id === pending.holding)) return;
  await book.save(applySplit(account, pending));
}
