import { getDocumentAsync } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { book, standInSwitch } from '@/book/current';
import { storage } from '@/lib/storage';
import { CopyError, maxCopyBytes } from './format';
import type { CheckedCopy, CopyPart } from './format';
import { createCopyService } from './service';
import type { CopyFiles } from './service';

const parts = new Map<string, CopyPart>();
export function registerCopyPart(part: CopyPart) {
  parts.set(part.name, part);
}

// Future modules share the book writer and supply one replacement that includes every registered part.
let replaceTogether: ((copy: CheckedCopy) => Promise<void>) | undefined;
export function registerCopyReplacement(replace: (copy: CheckedCopy) => Promise<void>) {
  replaceTogether = replace;
}

const subscribers = new Set<() => void>();
export function subscribeToCopies(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}
const tell = () => { for (const l of subscribers) l(); };

async function read(file: File) {
  if (!file.exists) throw new CopyError('This copy can’t be opened.');
  if (file.size > maxCopyBytes) throw new CopyError('This copy is too large to open.');
  return file.text();
}

async function publish(dir: Directory, name: string, text: string) {
  dir.create({ idempotent: true, intermediates: true });
  const pending = new File(dir, `.${name}.pending`);
  const final = new File(dir, name);
  if (pending.exists) pending.delete();
  try {
    pending.create();
    pending.write(text);
    if (await read(pending) !== text) throw new CopyError('The copy couldn’t be saved completely.');
    // Same directory. The final name appears only after the file has been fully written and checked.
    await pending.move(final, { overwrite: false });
    tell();
  } finally {
    // Moving updates the File object's URI, so check the original path separately.
    const leftover = new File(dir, `.${name}.pending`);
    if (leftover.exists) leftover.delete();
  }
}

function mobileFiles(dir: Directory): CopyFiles {
  return {
    list: async () => dir.exists ? dir.list().filter((item) => item instanceof File).map((file) => file.name) : [],
    read: (name) => read(new File(dir, name)),
    publish: (name, text) => publish(dir, name, text),
    remove: async (name) => {
      const file = new File(dir, name);
      if (file.exists) file.delete();
      tell();
    },
  };
}

function service(standIn: boolean) {
  return createCopyService(
    mobileFiles(new Directory(Paths.document, standIn ? 'test-copies' : 'copies')),
    {
      everything: () => book.everything(),
      replace: (copy) => {
        if (!Object.keys(copy.parts).length && !parts.size) return book.replace(copy.book);
        if (replaceTogether) return replaceTogether(copy);
        throw new CopyError('This version can’t restore all the data in this copy together.');
      },
    },
    () => standIn ? [] : [...parts.values()],
    standIn,
  );
}

const real = service(false);
const test = service(true);
const lastSharedKey = (standIn: boolean) => standIn ? 'copies.lastSharedTest' : 'copies.lastShared';

export function copiesFor(standIn: boolean) {
  return standIn ? test : real;
}

export async function shareCopy(standIn: boolean, now: Date) {
  if (!(await isAvailableAsync())) throw new CopyError('Sharing is unavailable on this device.');
  const dir = new Directory(Paths.cache, standIn ? 'test-copy-to-share' : 'copy-to-share');
  const name = `${standIn ? 'broker-hub-test' : 'broker-hub'}-${now.toISOString().slice(0, 10)}.json`;
  // Keep the cache copy available for the receiving app until the next export.
  await copiesFor(standIn).exportCopy(now, async (text) => {
    if (standInSwitch.on() !== standIn) throw new CopyError('The active accounts changed.');
    if (dir.exists) dir.delete();
    await publish(dir, name, text);
  });
  await shareAsync(new File(dir, name).uri, { mimeType: 'application/json', UTI: 'public.json' });
  storage.set(lastSharedKey(standIn), now.toISOString());
  tell();
}

export function lastSharedCopy(standIn: boolean) {
  return storage.get(lastSharedKey(standIn));
}

export async function pickCopy(standIn: boolean) {
  const picked = await getDocumentAsync({ copyToCacheDirectory: true });
  if (picked.canceled) return null;
  const file = new File(picked.assets[0].uri);
  try {
    return copiesFor(standIn).preview(await read(file));
  } finally {
    if (file.exists) file.delete(); // The picker gave us a private cache copy.
  }
}
