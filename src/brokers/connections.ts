import type { Book } from '../book/types.ts';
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
  const per = () => ({ commit: createQueue(), generation: 0, refreshing: null as Promise<Outcome> | null });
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
    const { saved, account } = await mine.commit(() => savedKeys(broker));
    const keys = saved === null ? null : readKeys(broker, saved);
    if (!keys) return { ok: false, problem: 'badKey' };

    // With trades missing, only a read from the start can fill the gap
    const answer = await fetchWith(keys, (await states.get(broker))?.tradesIncomplete ? null : account!.asOf);
    return mine.commit(async (): Promise<Outcome> => {
      // Disconnected, or connected again, while this was on its way: this answer no longer counts
      if (generation !== mine.generation) return { ok: true };
      const before = await accountOf(broker);
      if (!before) return { ok: true };
      const missing = answer.ok ? !!answer.tradesIncomplete : !!(await states.get(broker))?.tradesIncomplete;
      await states.set(broker, { triedAt: now().getTime(), problem: answer.ok ? null : answer.problem, tradesIncomplete: missing });
      if (!answer.ok) return { ok: false, problem: answer.problem };
      // Holdings from an older day don't replace newer ones; its trades still count
      const older = answer.account.asOf.slice(0, 10) < before.asOf.slice(0, 10);
      await book.save(older ? before : answer.account, answer.trades, answer.dividends);
      return done(answer);
    });
  }

  return {
    open: (credentials) => client(credentials),

    async connect(credentials) {
      const { broker } = credentials;
      const mine = brokers[broker];
      const answer = await fetchWith(credentials, null);
      if (!answer.ok) return { ok: false, problem: answer.problem };
      return mine.commit(async (): Promise<Outcome> => {
        const previous = await secrets.get(nameOf(broker));
        const { broker: _, ...keys } = credentials;
        await secrets.set(nameOf(broker), JSON.stringify(keys));
        try {
          await book.save(answer.account, answer.trades, answer.dividends);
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
      await mine.commit(async () => {
        mine.generation += 1;
        mine.refreshing = null;
        await secrets.remove(nameOf(broker));
        await states.clear(broker);
        if (removeHoldings) return book.remove(broker);
        // Nothing will update these any more, so they can be edited like typed ones
        const account = await accountOf(broker);
        if (account) await book.save({ ...account, source: 'typed' });
      });
    },
  };
}
