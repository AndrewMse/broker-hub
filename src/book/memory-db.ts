import { DatabaseSync } from 'node:sqlite';
import { createDatabase, type Connection, type SqlValue } from '../lib/database.ts';

/** For tests: the app's database rules over a real SQLite in memory. */
export function memoryDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  const reader = {
    getAllAsync: async <T>(sql: string, params: SqlValue[]) => sqlite.prepare(sql).all(...params) as T[],
    getFirstAsync: async <T>(sql: string, params: SqlValue[]) => (sqlite.prepare(sql).get(...params) ?? null) as T | null,
  };
  const connection: Connection = {
    ...reader,
    async transaction(task) {
      sqlite.exec('BEGIN EXCLUSIVE');
      try {
        await task({
          ...reader,
          runAsync: async (sql, params) => sqlite.prepare(sql).run(...params),
          execAsync: async (sql) => sqlite.exec(sql),
        });
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  /** Everything in the file, as text */
  const dump = () =>
    (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map(({ name }) => `${name}: ${JSON.stringify(sqlite.prepare(`SELECT * FROM "${name}"`).all())}`)
      .join('\n');
  return { db: createDatabase(async () => connection), dump };
}
