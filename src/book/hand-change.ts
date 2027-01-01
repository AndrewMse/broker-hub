import type { BrokerId } from '../api/types.ts';
import { typedAccount } from './splits.ts';
import type { BookAccount, BookHolding } from './types.ts';

/** One thing the owner did on the typed-account screen. Pure. */
export type HandChange =
  | { kind: 'saveHolding'; holding: BookHolding; editing: boolean }
  | { kind: 'removeHolding'; id: string }
  | { kind: 'saveCash'; entry: BookAccount['cash'][number]; replaces: string | null }
  | { kind: 'removeCash'; currency: string }
  | { kind: 'upToDate' };

/**
 * The account after the change, worked out from the account as saved now, not as the screen last
 * showed it. `connected`: it updates from the broker, so it isn't changed by hand. `gone`: what was
 * being edited isn't there any more.
 *
 * `checked` are the holdings whose splits were looked up with none waiting, or null.
 */
export function changeByHand(
  before: BookAccount | null,
  broker: BrokerId,
  change: HandChange,
  { today, checked }: { today: string; checked: string[] | null },
): BookAccount | 'connected' | 'gone' {
  if (before?.source === 'connected') return 'connected';
  let holdings = before?.holdings ?? [];
  let cash = before?.cash ?? [];
  let changed: string | undefined;
  if (change.kind === 'saveHolding') {
    const { holding } = change;
    const there = holdings.some((h) => h.id === holding.id);
    if (change.editing && !there) return 'gone';
    holdings = there ? holdings.map((h) => (h.id === holding.id ? holding : h)) : [...holdings, holding];
    changed = holding.id;
  } else if (!before) {
    if (change.kind !== 'saveCash') return 'gone';
  }
  if (change.kind === 'removeHolding') holdings = holdings.filter((h) => h.id !== change.id);
  if (change.kind === 'removeCash') cash = cash.filter((c) => c.currency !== change.currency);
  if (change.kind === 'saveCash') cash = [...cash.filter((c) => c.currency !== change.replaces && c.currency !== change.entry.currency), change.entry];
  const splitsChecked = change.kind === 'upToDate' || !before?.holdings.length || (checked !== null && before.holdings.every((h) => checked.includes(h.id)));
  return typedAccount({ broker, asOf: before?.asOf ?? today, cash, holdings }, { today, splitsChecked, changed });
}
