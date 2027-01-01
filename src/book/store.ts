import { NotAvailableError } from '@/api/errors';
import type { Book } from './types';

/**
 * Job B: the saved book, in `hub.db` through `@/lib/db`. Until then nothing is saved, so the app
 * shows the sample. Everyone else uses `book` from `./current`, which tells the app about changes.
 */
export const savedBook: Book = {
  accounts: async () => [],
  trades: async () => [],
  save: async () => {
    throw new NotAvailableError();
  },
  remove: async () => {
    throw new NotAvailableError();
  },
  everything: async () => ({ accounts: [], trades: [], dividends: [], totals: [] }),
  replace: async () => {
    throw new NotAvailableError();
  },
};
