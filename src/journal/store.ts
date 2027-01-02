/** What the journal screen uses: the real trades of the saved accounts, and their notes. */
import { book, standInSwitch } from '@/book/current';
import { registerCopyPart } from '@/copies/mobile';
import { db } from '@/lib/db';
import { tax } from '@/tax/app';
import { resultsOf } from '@/tax/trades';
import { realJournal, type RealNote } from './model';
import { createRealNotes, memoryNotes } from './service';

const saved = createRealNotes(db);
const standIn = memoryNotes();
const notes = () => (standInSwitch.on() ? standIn : saved);
const listeners = new Set<() => void>();

registerCopyPart(saved.part);

export async function loadRealJournal() {
  const [all, inputs, own] = await Promise.all([book.everything(), tax.inputs(), notes().list()]);
  // The country rule only changes which country a sale counts for, which the journal doesn't show
  const results = resultsOf(all.trades, all.accounts, 'issuer', inputs);
  // What is held has the better name; what was sold is named by its trades
  const sold = all.trades.flatMap((t) => (t.name ? [{ id: t.holding, broker: t.broker, code: null, name: t.name }] : []));
  return realJournal(results, [...all.accounts.flatMap((a) => a.holdings), ...sold], own);
}

export async function saveRealNote(note: RealNote) {
  await notes().set(note);
  listeners.forEach((listener) => listener());
}

export function subscribeToNotes(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
