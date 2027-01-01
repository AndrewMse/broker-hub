import type { Book, BookAccount } from '../book/types.ts';
import { createQueue } from '../lib/queue.ts';
import type { ConnectionState, States } from './state.ts';
import type { Connected, Connection, Connections, Credentials, Outcome } from './types.ts';

/**
 * What "connected" means: keys in the Keychain and a saved account that came from them. Everything
 * that writes keys or holdings for a broker goes through that broker's queue, and never waits for
 * the internet in it.
 */
export interface Secrets {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
}

const everyMs: Record<Connected, number> = { etoro: 3_600_000, ibkr: 86_400_000 };

/** Whether to refresh without being asked. */
export function isDue(broker: Connected, state: ConnectionState | null, now: number): boolean {
  if (!state) return true;
  if (state.problem === 'badKey' || state.problem === 'expiredKey' || state.problem === 'notAllowed') return false;
  const passed = now - state.triedAt;
  // A time in the future means the phone's clock was changed
  if (passed < 0) return true;
  return passed >= (state.problem === 'offline' ? 5 * 60_000 : everyMs[broker]);
}

const nameOf = (broker: Connected) => `brokers.${broker}`;

const done = (answer: { tradesIncomplete?: boolean }): Outcome => (answer.tradesIncomplete ? { ok: true, tradesIncomplete: true } : { ok: true });

function readKeys(broker: Connected, saved: string): Credentials | null {
  try {
    const keys = JSON.parse(saved) as Record<string, unknown>;
    const text = (x: unknown) => (typeof x === 'string' ? x : null);
    if (broker === 'ibkr') {
      const queryNumber = text(keys.queryNumber);
      const token = text(keys.token);
      return queryNumber && token ? { broker, queryNumber, token } : null;
    }
    const userKey = text(keys.userKey);
    return userKey ? { broker, userKey, publicKey: text(keys.publicKey) } : null;
  } catch {
    return null;
  }
}

export function createConnectionsWith({
  book,
  secrets,
  states,
  client,
  now,
}: {
  book: Book;
  secrets: Secrets;
  states: States;
  client: (credentials: Credentials) => Connection;
  now: () => Date;
}): Connections {
  /** `asked` counts the times the owner asked to connect or disconnect: only the last one counts */
  const per = () => ({ commit: createQueue(), generation: 0, asked: 0, refreshing: null as Promise<Outcome> | null });
  const brokers = { etoro: per(), ibkr: per() };

  const accountOf = async (broker: Connected) => (await book.accounts()).find((a) => a.broker === broker && a.source === 'connected');

  /** The saved keys. Keys with no account are left over from a deleted app: they are removed. Call inside the queue. */
  async function savedKeys(broker: Connected) {
    const saved = await secrets.get(nameOf(broker));
    if (saved === null) return { saved: null, account: undefined };
    const account = await accountOf(broker);
    if (!account) {
      await secrets.remove(nameOf(broker));
      await states.clear(broker);
      return { saved: null, account };
    }
    return { saved, account };
  }

  const fetchWith = async (credentials: Credentials, since: string | null) => {
    try {
      return await client(credentials).fetch(since);
    } catch {
      return { ok: false, problem: 'incomplete' } as const;
    }
  };

  async function refresh(broker: Connected): Promise<Outcome> {
    const mine = brokers[broker];
    const generation = mine.generation;
    const discards = book.discards(broker);
    const { saved, account } = await mine.commit(() => savedKeys(broker));
    const keys = saved === null ? null : readKeys(broker, saved);
    if (!keys) return { ok: false, problem: 'badKey' };

    // With trades missing, only a read from the start can fill the gap
    const answer = await fetchWith(keys, (await states.get(broker))?.tradesIncomplete ? null : account!.asOf);
    // Restored, removed, typed or saved since this set off: the answer is older than what is there
    const seen = JSON.stringify(account);
    const untouched = (before: BookAccount | null | undefined): before is BookAccount =>
      !!before && book.discards(broker) === discards && JSON.stringify(before) === seen;
    return mine.commit(async (): Promise<Outcome> => {
      // Disconnected, or connected again, while this was on its way: this answer no longer counts
      if (generation !== mine.generation) return { ok: true };
      if (!untouched(await accountOf(broker))) return { ok: true };
      const missing = answer.ok ? !!answer.tradesIncomplete : !!(await states.get(broker))?.tradesIncomplete;
      await states.set(broker, { triedAt: now().getTime(), problem: answer.ok ? null : answer.problem, tradesIncomplete: missing });
      if (!answer.ok) return { ok: false, problem: answer.problem };
      const saved = await book.update(broker, (before) => {
        if (!untouched(before)) return null;
        // Holdings from an older day don't replace newer ones; its trades still count
        const older = answer.account.asOf.slice(0, 10) < before.asOf.slice(0, 10);
        return { account: older ? before : answer.account, trades: answer.trades, dividends: answer.dividends };
      });
      return saved ? done(answer) : { ok: true };
    });
  }

  return {
    open: (credentials) => client(credentials),

    async connect(credentials) {
      const { broker } = credentials;
      const mine = brokers[broker];
      const asked = ++mine.asked;
      const discards = book.discards(broker);
      const find = async () => (await book.accounts()).find((a) => a.broker === broker) ?? null;
      const started = JSON.stringify(await find());
      const answer = await fetchWith(credentials, null);
      if (!answer.ok) return { ok: false, problem: answer.problem };
      return mine.commit(async (): Promise<Outcome> => {
        // Thrown, so that the setup screen says nothing was saved and offers to try again
        const outdated = () => new Error('The account changed while connecting.');
        if (asked !== mine.asked) throw outdated();
        const previous = await secrets.get(nameOf(broker));
        const { broker: _, ...keys } = credentials;
        await secrets.set(nameOf(broker), JSON.stringify(keys));
        try {
          const saved = await book.update(broker, (before) => {
            if (book.discards(broker) !== discards) return null;
            // Typed in, or edited by hand, since this set off
            if (before?.source === 'typed' && JSON.stringify(before) !== started) return null;
            return { account: answer.account, trades: answer.trades, dividends: answer.dividends };
          });
          if (!saved) throw outdated();
        } catch (error) {
          if (previous === null) await secrets.remove(nameOf(broker));
          else await secrets.set(nameOf(broker), previous);
          throw error;
        }
        mine.generation += 1;
        // A refresh with the old keys mustn't stand in for one with these
        mine.refreshing = null;
        await states.set(broker, { triedAt: now().getTime(), problem: null, tradesIncomplete: answer.tradesIncomplete });
        return done(answer);
      });
    },

    refresh(broker) {
      const mine = brokers[broker];
      if (!mine.refreshing) {
        const running = refresh(broker).finally(() => {
          if (mine.refreshing === running) mine.refreshing = null;
        });
        mine.refreshing = running;
      }
      return mine.refreshing;
    },

    async status(broker) {
      const { saved } = await brokers[broker].commit(() => savedKeys(broker));
      if (saved === null) return { connected: false, problem: null };
      const state = await states.get(broker);
      return { connected: true, problem: state?.problem ?? null, ...(state?.tradesIncomplete ? { tradesIncomplete: true } : {}) };
    },

    async disconnect(broker, removeHoldings) {
      const mine = brokers[broker];
      mine.asked += 1;
      await mine.commit(async () => {
        mine.generation += 1;
        mine.refreshing = null;
        await secrets.remove(nameOf(broker));
        await states.clear(broker);
        if (removeHoldings) return book.remove(broker);
        // Nothing will update these any more, so they can be edited like typed ones
        await book.update(broker, (before) => (before?.source === 'connected' ? { account: { ...before, source: 'typed' } } : null));
      });
    },
  };
}
