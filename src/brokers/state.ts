import type { createDatabase } from '../lib/database.ts';
import type { Connected, ConnectProblem } from './types.ts';

/** When each connection was last tried and what went wrong. Never a key. */
export interface ConnectionState {
  triedAt: number;
  problem: ConnectProblem | null;
  /** The last answer didn't have the whole trade history */
  tradesIncomplete?: boolean;
}

type Database = ReturnType<typeof createDatabase>;

const schema = {
  name: 'connections',
  migrations: [
    'CREATE TABLE connections (broker TEXT PRIMARY KEY, tried_at INTEGER NOT NULL, problem TEXT)',
    'ALTER TABLE connections ADD COLUMN trades_incomplete INTEGER NOT NULL DEFAULT 0',
  ],
};

export function createStates(db: Database) {
  db.register(schema);
  return {
    get: (broker: Connected) =>
      db.read(async (r) => {
        const row = await r.getFirstAsync<{ tried_at: number; problem: ConnectProblem | null; trades_incomplete: number }>(
          'SELECT tried_at, problem, trades_incomplete FROM connections WHERE broker = ?',
          [broker],
        );
        return row ? { triedAt: row.tried_at, problem: row.problem, ...(row.trades_incomplete ? { tradesIncomplete: true } : {}) } : null;
      }),
    set: (broker: Connected, state: ConnectionState) =>
      db.write(async (tx) => {
        await tx.runAsync('INSERT OR REPLACE INTO connections (broker, tried_at, problem, trades_incomplete) VALUES (?, ?, ?, ?)', [
          broker,
          state.triedAt,
          state.problem,
          state.tradesIncomplete ? 1 : 0,
        ]);
      }),
    clear: (broker: Connected) =>
      db.write(async (tx) => {
        await tx.runAsync('DELETE FROM connections WHERE broker = ?', [broker]);
      }),
  };
}

export type States = ReturnType<typeof createStates>;
