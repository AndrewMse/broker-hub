import type { Reader, Schema, Tx } from '../lib/database.ts';
import { isWatchlist } from './model.ts';
import type { WatchedStock } from './model.ts';

export const watchlistSchema: Schema = {
  name: 'watchlist',
  migrations: [`CREATE TABLE IF NOT EXISTS watchlist (
    code TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    exchange TEXT NOT NULL,
    position INTEGER UNIQUE NOT NULL
  )`],
};

export function readWatchlistFrom(reader: Reader): Promise<WatchedStock[]> {
  return reader.getAllAsync('SELECT code, name, exchange FROM watchlist ORDER BY position', []);
}

/** Called inside the shared transaction when restoring a checked copy. */
export async function writeWatchlistPart(tx: Tx, part: unknown): Promise<void> {
  if (!isWatchlist(part)) throw new Error('The watchlist data in this copy is invalid.');
  await tx.runAsync('DELETE FROM watchlist', []);
  for (const [position, stock] of part.entries()) {
    await tx.runAsync('INSERT INTO watchlist (code, name, exchange, position) VALUES (?, ?, ?, ?)', [stock.code, stock.name, stock.exchange, position]);
  }
}
