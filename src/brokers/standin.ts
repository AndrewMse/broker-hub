import { standInAccounts } from '../book/standin/book.ts';
import type { Book } from '../book/types.ts';
import type { Connected, Connection, Connections, ConnectProblem, Credentials, Outcome } from './types.ts';

/**
 * STAND-IN, development only: no request leaves the app.
 * To see a problem, type its name in the key or token field, for example `expiredKey`.
 * `later:expiredKey` connects fine and fails on the next update. `tradesMissing` connects with an
 * unfinished trade history. Anything else works.
 */
const problems: ConnectProblem[] = ['offline', 'badKey', 'expiredKey', 'notAllowed', 'busy', 'notReady', 'incomplete'];

export function createStandInConnections(book: Book, now: () => Date): Connections {
  const saved = new Map<Connected, Credentials>();
  const failed = new Map<Connected, ConnectProblem>();
  const missing = (c: Credentials | undefined) => !!c && typed(c) === 'tradesMissing';

  const typed = (c: Credentials) => (c.broker === 'ibkr' ? c.token : c.userKey).trim();
  const named = (text: string) => problems.find((p) => p === text);

  function open(credentials: Credentials, later = false): Connection {
    const text = typed(credentials);
    const problem = named(later ? text.replace(/^later:/, '') : text);
    const answer = (): Outcome => (problem ? { ok: false, problem } : { ok: true });
    return {
      broker: credentials.broker,
      test: async () => answer(),
      async fetch() {
        if (problem) return { ok: false, problem };
        const account = standInAccounts(now()).find((a) => a.broker === credentials.broker)!;
        return { ok: true, account, trades: [], dividends: [] };
      },
    };
  }

  async function update(credentials: Credentials, later: boolean): Promise<Outcome> {
    const answer = await open(credentials, later).fetch(null);
    if (!answer.ok) return answer;
    await book.save(answer.account, answer.trades, answer.dividends);
    return { ok: true };
  }

  return {
    open: (credentials) => open(credentials),
    async connect(credentials) {
      const outcome = await update(credentials, false);
      if (outcome.ok) {
        saved.set(credentials.broker, credentials);
        failed.delete(credentials.broker);
      }
      return outcome;
    },
    async refresh(broker) {
      // The starting accounts count as connected with keys that work
      const credentials: Credentials =
        saved.get(broker) ?? (broker === 'ibkr' ? { broker, queryNumber: '0', token: 'stand-in' } : { broker, userKey: 'stand-in', publicKey: null });
      const outcome = await update(credentials, true);
      if (outcome.ok) failed.delete(broker);
      else failed.set(broker, outcome.problem);
      return outcome;
    },
    async status(broker) {
      const connected = saved.has(broker) || (await book.accounts()).some((a) => a.broker === broker && a.source === 'connected');
      return { connected, problem: failed.get(broker) ?? null, ...(missing(saved.get(broker)) ? { tradesIncomplete: true } : {}) };
    },
    async disconnect(broker, removeHoldings) {
      saved.delete(broker);
      failed.delete(broker);
      if (removeHoldings) return book.remove(broker);
      await book.update(broker, (before) => (before ? { account: { ...before, source: 'typed' } } : null));
    },
  };
}
