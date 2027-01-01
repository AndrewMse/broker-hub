import type { BookData } from '../book/types.ts';
import { createQueue } from '../lib/queue.ts';
import { checkCopy, makeCopy } from './format.ts';
import type { CheckedCopy, CopyPart } from './format.ts';

export interface CopyFiles {
  list(): Promise<string[]>;
  read(name: string): Promise<string>;
  /** Publish only a complete file and fail if the destination already exists. */
  publish(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}

export interface CopyStorage {
  everything(): Promise<BookData>;
  /** One atomic replacement, including registered modules, using the book's writer. */
  replace(copy: CheckedCopy): Promise<void>;
}

export interface SavedCopy {
  name: string;
  day: string;
  beforeRestore: boolean;
}

const dailyFile = /^day-(\d{4}-\d{2}-\d{2})\.json$/;

export function createCopyService(files: CopyFiles, storage: CopyStorage, modules: () => readonly CopyPart[], standIn = false) {
  const inTurn = createQueue();
  const dailyNames = async () => (await files.list()).filter((name) => dailyFile.test(name)).sort().reverse();

  async function snapshot(now: Date, registered: readonly CopyPart[], book?: BookData) {
    const data = book ?? await storage.everything();
    const parts = Object.fromEntries(await Promise.all(registered.map(async (part) => [part.name, await part.read()])));
    return makeCopy(data, now.toISOString(), parts, registered, standIn);
  }

  // Read and check only when selected. A damaged copy is reported at that point and doesn't block the other six.
  async function list(): Promise<SavedCopy[]> {
    const names = await files.list();
    return names.flatMap((name) => {
      const daily = dailyFile.exec(name);
      if (daily) return [{ name, day: daily[1], beforeRestore: false }];
      const backup = /^before-restore-(\d{13})-\d+\.json$/.exec(name);
      return backup ? [{ name, day: new Date(Number(backup[1])).toISOString(), beforeRestore: true }] : [];
    }).sort((a, b) => b.day.localeCompare(a.day));
  }

  return {
    list,
    preview(text: string) {
      return checkCopy(text, modules(), standIn);
    },
    previewSaved(name: string) {
      return inTurn(async () => checkCopy(await files.read(name), modules(), standIn));
    },
    auto(now: Date, day: string, allowed: () => boolean) {
      return inTurn(async () => {
        if (standIn || !allowed()) return;
        const name = `day-${day}.json`;
        const names = await dailyNames();
        if (names.includes(name)) {
          for (const old of names.slice(7)) await files.remove(old);
          return;
        }
        const data = await storage.everything();
        const registered = modules();
        const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
        // Without accounts there can still be a watchlist, alerts or a practice account to keep
        const anything = data.accounts.length > 0 ||
          (await Promise.all(registered.map(async (part) => !same(await part.read(), part.empty())))).some(Boolean);
        if (!allowed() || !anything) return;
        const text = await snapshot(now, registered, data);
        if (!allowed()) return;
        await files.publish(name, text);
        for (const old of (await dailyNames()).slice(7)) await files.remove(old);
      });
    },
    exportCopy(now: Date, publish: (text: string) => Promise<void>) {
      return inTurn(async () => {
        await publish(await snapshot(now, modules()));
      });
    },
    restore(copy: CheckedCopy, now: Date, stillAllowed: () => boolean) {
      return inTurn(async () => {
        if (!stillAllowed()) throw new Error('The active accounts changed.');
        const registered = modules();
        const prefix = `before-restore-${now.getTime()}`;
        const names = await files.list();
        let number = 1;
        while (names.includes(`${prefix}-${number}.json`)) number += 1;
        const text = await snapshot(now, registered);
        if (!stillAllowed()) throw new Error('The active accounts changed.');
        await files.publish(`${prefix}-${number}.json`, text);
        if (!stillAllowed()) throw new Error('The active accounts changed.');
        await storage.replace(copy);
      });
    },
  };
}
