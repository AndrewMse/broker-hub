import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { book, changed, standInSwitch } from '@/book/current';
import { savedBook } from '@/book/store';
import { db } from '@/lib/db';
import { prices } from '@/prices';
import { createTaxService } from './service';
import { maxStatementBytes, StatementError } from './statement';
import { createTaxStore, memoryTaxStore } from './store';

/**
 * The one way screens reach the real tax figures' inputs, statements and "close a loss". The year's
 * figures themselves come from `useTaxYear` in `@/api/queries`.
 */

export const savedTaxStore = createTaxStore(db);
const standInStore = memoryTaxStore();

export const tax = createTaxService({
  book,
  store: () => (standInSwitch.on() ? standInStore : savedTaxStore),
  prices,
  now: () => new Date(),
  changed,
  async addHistory(trades, dividends, asOf) {
    const empty = { broker: 'ibkr' as const, source: 'typed' as const, asOf, cash: [], holdings: [] };
    if (standInSwitch.on()) {
      const account = (await book.accounts()).find((a) => a.broker === 'ibkr') ?? empty;
      await book.save(account, trades, dividends);
    } else await savedBook.addHistory(empty, trades, dividends);
  },
});

/** Lets the owner choose a statement file. Null when they cancel. Throws `StatementError` in plain words. */
export async function pickStatement() {
  const picked = await getDocumentAsync({ copyToCacheDirectory: true });
  if (picked.canceled) return null;
  const file = new File(picked.assets[0].uri);
  try {
    if (file.size > maxStatementBytes) throw new StatementError('That file is too large for a statement.');
    return await tax.previewStatement(await file.text());
  } finally {
    // The picker gave us a private cache copy, which holds the account number
    if (file.exists) file.delete();
  }
}
