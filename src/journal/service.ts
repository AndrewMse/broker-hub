/** The reasons and notes on real trades, in `hub.db`, and their part of a copy. */
import type { createDatabase, Reader, Schema, Tx } from '../lib/database.ts';
import { noteLength, reasonLength, type RealNote } from './model.ts';

const schema: Schema = { name: 'journal', migrations: ['CREATE TABLE journal_notes (key TEXT PRIMARY KEY NOT NULL, data TEXT NOT NULL)'] };

const fields = ['key', 'reason', 'note', 'name', 'on'] as const;

function isNote(v: unknown): v is RealNote {
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.keys(v).length !== fields.length) return false;
  const n = v as Record<string, unknown>;
  return (
    fields.every((f) => typeof n[f] === 'string') &&
    (n.key as string).startsWith('real:') &&
    (n.reason as string).length <= reasonLength &&
    (n.note as string).length <= noteLength &&
    !!(n.reason || n.note)
  );
}

export const isNotes = (v: unknown): v is RealNote[] => Array.isArray(v) && v.every(isNote) && new Set(v.map((n) => n.key)).size === v.length;

/** Trimmed and cut to length; null when nothing is left to keep. */
export function cleanNote(n: RealNote): RealNote | null {
  const reason = n.reason.trim().slice(0, reasonLength);
  const note = n.note.trim().slice(0, noteLength);
  return reason || note ? { key: n.key, reason, note, name: n.name, on: n.on } : null;
}

export interface NoteStore {
  list(): Promise<RealNote[]>;
  /** Emptying both the reason and the note removes it */
  set(note: RealNote): Promise<void>;
}

export function createRealNotes(db: ReturnType<typeof createDatabase>) {
  db.register(schema);

  const readFrom = async (from: Reader) =>
    (await from.getAllAsync<{ data: string }>('SELECT data FROM journal_notes ORDER BY key', [])).map((row) => JSON.parse(row.data) as RealNote);
  const put = (tx: Tx, note: RealNote) =>
    tx.runAsync('INSERT OR REPLACE INTO journal_notes (key, data) VALUES (?, ?)', [note.key, JSON.stringify(note)]);

  return {
    list: () => db.read(readFrom),

    set: (note: RealNote) =>
      db.write(async (tx) => {
        const next = cleanNote(note);
        if (!next) await tx.runAsync('DELETE FROM journal_notes WHERE key = ?', [note.key]);
        else if (isNote(next)) await put(tx, next);
        else throw new Error('This note can’t be saved.');
      }),

    /** For copies. Only a restore removes notes: refreshing or removing a broker never does. */
    part: {
      name: 'journal',
      label: 'notes on real trades',
      read: () => db.read(readFrom),
      check: isNotes,
      empty: (): RealNote[] => [],
      async write(tx: Tx, value: unknown) {
        if (!isNotes(value)) throw new Error('The trade notes in this copy are invalid.');
        await tx.runAsync('DELETE FROM journal_notes', []);
        for (const note of value) await put(tx, note);
      },
    },
  };
}

/** For the invented accounts in development: their notes never reach the database. */
export function memoryNotes(): NoteStore {
  const notes = new Map<string, RealNote>();
  return {
    list: async () => [...notes.values()],
    async set(note) {
      const next = cleanNote(note);
      if (next) notes.set(next.key, next);
      else notes.delete(note.key);
    },
  };
}
