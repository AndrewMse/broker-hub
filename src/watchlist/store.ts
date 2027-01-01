import { registerCopyPart } from '@/copies/mobile';
import { db } from '@/lib/db';
import { editWatchlist, isWatchlist } from './model';
import type { WatchlistEdit } from './model';
import { readWatchlistFrom, watchlistSchema, writeWatchlistPart } from './sql';

export { writeWatchlistPart } from './sql';

db.register(watchlistSchema);
export const readWatchlist = () => db.read(readWatchlistFrom);

registerCopyPart({ name: 'watchlist', label: 'watchlist', read: readWatchlist, check: isWatchlist, empty: () => [] });

export const changeWatchlist = (edit: WatchlistEdit) => db.write(async (tx) => {
  const list = await readWatchlistFrom(tx);
  const next = editWatchlist(list, edit);
  if (next !== list) await writeWatchlistPart(tx, next);
  return next;
});
