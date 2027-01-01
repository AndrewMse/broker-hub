import { Platform } from 'react-native';
import { createDatabase, type Connection } from './database';

export type { Reader, Schema, SqlValue, Tx } from './database';

/**
 * The owner of `hub.db`. No other file opens it or starts a transaction:
 * use `db.register`, `db.write` and `db.read`.
 */
async function open(): Promise<Connection> {
  if (Platform.OS === 'web') throw new Error('The database is only available on the phone.');
  // Required lazily so the web bundle never touches SQLite
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily so the web bundle never evaluates it
  const SQLite = require('expo-sqlite') as typeof import('expo-sqlite');
  const database = await SQLite.openDatabaseAsync('hub.db');
  // Lets reads carry on while a write is in progress
  await database.execAsync('PRAGMA journal_mode = WAL');
  return {
    getAllAsync: <T>(sql: string, params: (string | number | null)[]) => database.getAllAsync<T>(sql, params),
    getFirstAsync: <T>(sql: string, params: (string | number | null)[]) => database.getFirstAsync<T>(sql, params),
    transaction: (task) => database.withExclusiveTransactionAsync(task),
  };
}

export const db = createDatabase(open);
