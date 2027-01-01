import type { createDatabase } from '../lib/database.ts';
import type { Connected, ConnectProblem } from './types.ts';

/** When each connection was last tried and what went wrong. Never a key. */
export interface ConnectionState {
  triedAt: number;
  problem: ConnectProblem | null;
}

type Database = ReturnType<typeof createDatabase>;

const schema = {
  name: 'connections',
  migrations: ['CREATE TABLE connections (broker TEXT PRIMARY KEY, tried_at INTEGER NOT NULL, problem TEXT)'],
};

export function createStates(db: Database) {
  db.register(schema);
  return {
    get: (broker: Connected) =>
      db.read(async (r) => {
        const row = await r.getFirstAsync<{ tried_at: number; problem: ConnectProblem | null }>('SELECT tried_at, problem FROM connections WHERE broker = ?', [broker]);
        return row ? { triedAt: row.tried_at, problem: row.problem } : null;
      }),
    set: (broker: Connected, state: ConnectionState) =>
      db.write(async (tx) => {
        await tx.runAsync('INSERT OR REPLACE INTO connections (broker, tried_at, problem) VALUES (?, ?, ?)', [broker, state.triedAt, state.problem]);
      }),
    clear: (broker: Connected) =>
      db.write(async (tx) => {
        await tx.runAsync('DELETE FROM connections WHERE broker = ?', [broker]);
      }),
  };
}

export type States = ReturnType<typeof createStates>;
