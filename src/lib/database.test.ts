import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createDatabase, type Connection, type SqlValue } from './database.ts';

/** A real SQLite in memory, standing in for the phone's. */
function memory(log: string[] = []) {
  const sqlite = new DatabaseSync(':memory:');
  const reader = {
    getAllAsync: async <T>(sql: string, params: SqlValue[]) => sqlite.prepare(sql).all(...params) as T[],
    getFirstAsync: async <T>(sql: string, params: SqlValue[]) => (sqlite.prepare(sql).get(...params) ?? null) as T | null,
  };
  const connection: Connection = {
    ...reader,
    async transaction(task) {
      sqlite.exec('BEGIN EXCLUSIVE');
      log.push('begin');
      try {
        await task({
          ...reader,
          runAsync: async (sql, params) => sqlite.prepare(sql).run(...params),
          execAsync: async (sql) => sqlite.exec(sql),
        });
        sqlite.exec('COMMIT');
        log.push('commit');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        log.push('rollback');
        throw error;
      }
    },
  };
  return connection;
}

const notes = { name: 'notes', migrations: ['CREATE TABLE notes (text TEXT NOT NULL)'] };
const insert = 'INSERT INTO notes (text) VALUES (?)';
const all = 'SELECT text FROM notes';
const pause = () => new Promise((r) => setTimeout(r, 5));

test('overlapping writes run one at a time, in order', async () => {
  const log: string[] = [];
  const db = createDatabase(async () => memory(log));
  db.register(notes);
  const write = (name: string) =>
    db.write(async (tx) => {
      log.push(`start ${name}`);
      await pause();
      await tx.runAsync(insert, [name]);
      log.push(`end ${name}`);
      return name;
    });
  assert.deepEqual(await Promise.all([write('a'), write('b')]), ['a', 'b']);
  assert.deepEqual(log.slice(-8), ['begin', 'start a', 'end a', 'commit', 'begin', 'start b', 'end b', 'commit']);
});

test('a failed write rolls back and does not block the next one', async () => {
  const db = createDatabase(async () => memory());
  db.register(notes);
  const failed = db.write(async (tx) => {
    await tx.runAsync(insert, ['half']);
    throw new Error('stopped');
  });
  const next = db.write(async (tx) => void (await tx.runAsync(insert, ['whole'])));
  await assert.rejects(failed, /stopped/);
  await next;
  const rows = await db.read((r) => r.getAllAsync<{ text: string }>(all, []));
  assert.deepEqual(rows.map((r) => r.text), ['whole']);
});

test('each module gets its tables once, and later steps are added', async () => {
  const connection = memory();
  const first = createDatabase(async () => connection);
  first.register(notes);
  await first.write(async (tx) => void (await tx.runAsync(insert, ['kept'])));

  const second = createDatabase(async () => connection);
  second.register({ name: 'notes', migrations: [...notes.migrations, 'ALTER TABLE notes ADD COLUMN done INTEGER'] });
  const rows = await second.read((r) => r.getAllAsync<{ text: string; done: number | null }>('SELECT text, done FROM notes', []));
  assert.equal(rows[0].text, 'kept');
  assert.equal(rows[0].done, null);
});

test('a failed migration changes nothing and is tried again', async () => {
  const connection = memory();
  const broken = createDatabase(async () => connection);
  broken.register({ name: 'notes', migrations: ['CREATE TABLE notes (text TEXT); NOT SQL'] });
  await assert.rejects(broken.read(async () => null));

  const fixed = createDatabase(async () => connection);
  fixed.register(notes);
  assert.deepEqual(await fixed.read((r) => r.getAllAsync(all, [])), []);
});
