import { createQueue } from './queue.ts';

/**
 * The rules of `hub.db`, without the phone: one write at a time, each in its own transaction, and
 * each module's tables brought up to date before its first use. `db.ts` plugs in expo-sqlite.
 */

export type SqlValue = string | number | null;

export interface Reader {
  getAllAsync<T>(sql: string, params: SqlValue[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params: SqlValue[]): Promise<T | null>;
}

export interface Tx extends Reader {
  runAsync(sql: string, params: SqlValue[]): Promise<unknown>;
  execAsync(sql: string): Promise<void>;
}

export interface Connection extends Reader {
  /** Commits when `task` resolves, rolls everything back when it throws. */
  transaction(task: (tx: Tx) => Promise<void>): Promise<void>;
}

/** One module's tables. Step `n` takes them from version `n` to `n + 1`. Only add steps, never edit one. */
export interface Schema {
  name: string;
  migrations: string[];
}

export function createDatabase(open: () => Promise<Connection>) {
  const queue = createQueue();
  const schemas: Schema[] = [];
  const done = new Set<string>();
  let connection: Promise<Connection> | undefined;

  const connect = () => {
    connection ??= open().catch((error) => {
      connection = undefined;
      throw error;
    });
    return connection;
  };

  async function migrate(db: Connection) {
    for (const schema of schemas) {
      if (done.has(schema.name)) continue;
      await db.transaction(async (tx) => {
        await tx.execAsync('CREATE TABLE IF NOT EXISTS schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)');
        const row = await tx.getFirstAsync<{ version: number }>('SELECT version FROM schema_versions WHERE name = ?', [schema.name]);
        const from = row?.version ?? 0;
        for (const step of schema.migrations.slice(from)) await tx.execAsync(step);
        if (schema.migrations.length > from) {
          await tx.runAsync('INSERT OR REPLACE INTO schema_versions (name, version) VALUES (?, ?)', [schema.name, schema.migrations.length]);
        }
      });
      done.add(schema.name);
    }
  }

  const ready = async () => {
    const db = await connect();
    if (schemas.some((s) => !done.has(s.name))) await queue(() => migrate(db));
    return db;
  };

  return {
    /** Call when the module is loaded, before its first read or write. */
    register(schema: Schema) {
      if (!schemas.some((s) => s.name === schema.name)) schemas.push(schema);
    },

    /**
     * One transaction, all or nothing. Never call `write` or `read` from inside it (it would wait for
     * itself), and never wait for the internet inside it.
     */
    async write<T>(task: (tx: Tx) => Promise<T>): Promise<T> {
      const db = await ready();
      return queue(async () => {
        let result!: T;
        await db.transaction(async (tx) => {
          result = await task(tx);
        });
        return result;
      });
    },

    async read<T>(task: (db: Reader) => Promise<T>): Promise<T> {
      return task(await ready());
    },
  };
}
