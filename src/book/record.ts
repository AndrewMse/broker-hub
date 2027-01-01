import { prices } from '@/prices';
import { changed, standInSwitch } from './current';
import { savedBook } from './store';
import { todaysTotals } from './totals';

let running: Promise<void> | null = null;

async function record() {
  const accounts = await savedBook.accounts();
  const totals = await todaysTotals(accounts, prices, new Date());
  // The chart only gains a point with a day's first total
  // A copy restored or an account changed meanwhile: the next run works the total out afresh
  if (totals.length && (await savedBook.saveTotals(totals, accounts))) await changed();
}

/** Saves today's total of the real book, or updates it. Asked again while running, it does once. */
export function recordToday(): Promise<void> {
  if (standInSwitch.on()) return Promise.resolve();
  running ??= record().finally(() => {
    running = null;
  });
  return running;
}
