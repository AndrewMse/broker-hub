import { createConnections } from '@/brokers';
import type { Connections } from '@/brokers/types';
import { savedBook } from './store';
import type { Book } from './types';

/**
 * The book and the connections the app uses: the saved ones, or in development the stand-ins.
 * Write through `book` only, or call `changed()` after writing some other way.
 */

// Inside `if (__DEV__)` so a production build doesn't even contain the stand-ins
let standIns: typeof import('../dev/standins') | null = null;
if (__DEV__) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- left out of production builds
  standIns = require('../dev/standins') as typeof import('../dev/standins');
}

let onChange: () => Promise<void> = async () => {};
export function setChangeListener(listener: () => Promise<void>) {
  onChange = listener;
}
export const changed = () => onChange();

const source = () => (standIns?.standInsOn() ? standIns.standInBook() : savedBook);

async function write(task: Promise<void>) {
  await task;
  // Saved is saved: a failed re-read shows on the screens, not as a failed save
  await changed().catch(() => {});
}

export const book: Book = {
  accounts: () => source().accounts(),
  trades: (year) => source().trades(year),
  everything: () => source().everything(),
  save: (account, trades, dividends) => write(source().save(account, trades, dividends)),
  async update(broker, change) {
    const saved = await source().update(broker, change);
    if (saved) await changed().catch(() => {});
    return saved;
  },
  discards: (broker) => source().discards(broker),
  remove: (broker) => write(source().remove(broker)),
  replace: (data) => write(source().replace(data)),
};

let real: Connections | undefined;
let pretend: Connections | undefined;
const connectionSource = () =>
  standIns?.standInsOn() ? (pretend ??= standIns.standInConnections(book)) : (real ??= createConnections(book));

export const connections: Connections = {
  open: (credentials) => connectionSource().open(credentials),
  connect: (credentials) => connectionSource().connect(credentials),
  refresh: (broker) => connectionSource().refresh(broker),
  status: (broker) => connectionSource().status(broker),
  disconnect: (broker, removeHoldings) => connectionSource().disconnect(broker, removeHoldings),
};

/** For the development switch in Settings. `available` is always false in production. */
export const standInSwitch = {
  available: standIns !== null,
  on: () => standIns?.standInsOn() ?? false,
  async set(on: boolean) {
    standIns?.setStandIns(on);
    await changed().catch(() => {});
  },
};

/** Invented answers for what the real side doesn't give yet, only while the stand-ins are on. */
export const standInAnswers = () => (standIns?.standInsOn() ? standIns.standInAnswers(book) : {});
