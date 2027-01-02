import { db } from '@/lib/db';
import { createSavedBook } from './sql-book';

/**
 * The saved book, in `hub.db` through `@/lib/db`. Everyone else uses `book` from `./current`, which
 * tells the app about changes.
 */
export const savedBook = createSavedBook(db, () => new Date());
