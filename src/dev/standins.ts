/**
 * Development only: invented accounts in memory, so screens can be built before the real book is.
 * Turned on in Settings, or from the start with `EXPO_PUBLIC_STANDINS=1 npx expo start`.
 * Reloading the app starts them afresh.
 */
import type { Api } from '@/api/contract';
import { createStandInAnswers } from '@/book/standin/answers';
import { createStandInBook } from '@/book/standin/book';
import type { Book } from '@/book/types';
import { createStandInConnections } from '@/brokers/standin';
import type { Connections } from '@/brokers/types';
import { storage } from '@/lib/storage';

const key = 'dev.standins';
// The choice made in Settings wins over the start-up one
let on = (storage.get(key) ?? (process.env.EXPO_PUBLIC_STANDINS === '1' ? 'on' : 'off')) === 'on';
let book: Book | undefined;

export const standInsOn = () => on;

export function setStandIns(next: boolean) {
  on = next;
  storage.set(key, next ? 'on' : 'off');
}

export const standInBook = (): Book => (book ??= createStandInBook(new Date()));
export const standInConnections = (target: Book): Connections => createStandInConnections(target, () => new Date());
export const standInAnswers = (from: Book): Partial<Api> => createStandInAnswers(from);
