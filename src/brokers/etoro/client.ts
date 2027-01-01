import { get, type Fetch } from '../http.ts';
import type { Connection, ConnectProblem, Credentials } from '../types.ts';
import { list, readCurrencies, readHoldings, readInstruments, readPortfolio, readTrades } from './read.ts';
import { etoroAddress, type etoroPaths } from './routes.ts';

type Keys = Extract<Credentials, { broker: 'etoro' }>;
const pageSize = 100;
/** 10,000 closed trades: about two minutes at the request limit */
const maxPages = 100;
/** eToro allows 60 requests a minute */
const perMinute = 55;
const minuteMs = 60_000;
const dayMs = 86_400_000;

class Refused extends Error {
  problem: ConnectProblem;
  constructor(problem: ConnectProblem) {
    super(problem);
    this.problem = problem;
  }
}

const requestId = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 3) | 8).toString(16);
  });

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function createEtoro({ fetch, now, sleep = wait }: { fetch: Fetch; now: () => Date; sleep?: (ms: number) => Promise<unknown> }) {
  /** When the last minute's requests were sent, for every connection made from here */
  const sent: number[] = [];
  async function turn() {
    // A clock set back would otherwise mean a very long wait
    if (sent.length && now().getTime() < sent[sent.length - 1]) sent.length = 0;
    while (sent.length && now().getTime() - sent[0] >= minuteMs) sent.shift();
    if (sent.length >= perMinute) {
      await sleep(minuteMs - (now().getTime() - sent[0]));
      sent.shift();
    }
    sent.push(now().getTime());
  }

  return (credentials: Keys): Connection => {
    const userKey = credentials.userKey.trim();
    const publicKey = credentials.publicKey?.trim() || null;

    async function ask(path: keyof typeof etoroPaths, query: Record<string, string> = {}, more: Record<string, string> = {}): Promise<unknown> {
      const headers: Record<string, string> = { 'x-request-id': requestId(), 'x-user-key': userKey, ...more };
      if (publicKey) headers['x-api-key'] = publicKey;
      await turn();
      const answer = await get(fetch, etoroAddress(path, query), headers);
      if (!answer) throw new Refused('offline');
      const { status, text } = answer;
      // Without the public key, which may be what was wanted, any refusal is about the keys
      if (status === 401 || (!publicKey && (status === 400 || status === 403))) throw new Refused('badKey');
      if (status === 403) throw new Refused('notAllowed');
      if (status === 429 || status >= 500) throw new Refused('busy');
      if (status !== 200) throw new Refused('incomplete');
      try {
        return JSON.parse(text);
      } catch {
        throw new Refused('incomplete');
      }
    }

    /** The currency of each holding. Null answers mean this key may not ask: dollars are used then. */
    async function currencies() {
      try {
        const me = (await ask('me')) as { realCid?: unknown };
        const cid = typeof me?.realCid === 'number' ? me.realCid : null;
        if (cid === null) return new Map<number, string>();
        return readCurrencies(await ask('breakdown', { mirrorLevel: 'Details' }, { CID: String(cid) }));
      } catch (error) {
        const problem = error instanceof Refused ? error.problem : null;
        // A passing failure fails the whole refresh, or holdings would change currency from one time to the next
        if (problem === 'offline' || problem === 'busy') throw error;
        return new Map<number, string>();
      }
    }

    async function closedTrades(since: string | null) {
      const oldest = now().getTime() - 364 * dayMs;
      const last = since ? Date.parse(since.slice(0, 10)) - 7 * dayMs : NaN;
      const minDate = day(Number.isNaN(last) ? oldest : Math.max(oldest, last));
      const rows = [];
      const read = async (page: number) => list(await ask('history', { minDate, page: String(page), pageSize: String(pageSize) }));
      for (let page = 1; page <= maxPages; page++) {
        let found;
        try {
          found = await read(page);
        } catch (error) {
          const limited = (e: unknown) => page > 1 && e instanceof Refused && e.problem === 'busy';
          if (!limited(error)) throw error;
          await sleep(minuteMs);
          try {
            found = await read(page);
          } catch (again) {
            if (!limited(again)) throw again;
            break;
          }
        }
        rows.push(...found);
        if (found.length < pageSize) return { rows, unfinished: false, minDate };
      }
      return { rows, unfinished: true, minDate };
    }

    async function fetchAll(since: string | null): ReturnType<Connection['fetch']> {
      if (!/^[\x21-\x7e]{1,2000}$/.test(userKey) || (publicKey && !/^[\x21-\x7e]{1,2000}$/.test(publicKey))) return { ok: false, problem: 'badKey' };
      try {
        const at = now().toISOString();
        const { positions, cash } = readPortfolio(await ask('portfolio'));
        const { rows: closed, unfinished, minDate } = await closedTrades(since);
        const ids = [...new Set([...positions.map((p) => p.instrumentId), ...closed.map((t) => t.instrumentId)])].filter((id) => typeof id === 'number');
        const display: unknown[] = [];
        for (let i = 0; i < ids.length; i += 100) display.push(await ask('instruments', { instrumentIds: ids.slice(i, i + 100).join(',') }));
        const instruments = ids.length ? readInstruments(display, await ask('exchanges'), await ask('instrumentTypes')) : new Map();
        const known = positions.length ? await currencies() : new Map<number, string>();
        return {
          ok: true,
          account: {
            broker: 'etoro',
            source: 'connected',
            asOf: at,
            covered: unfinished ? [] : [{ from: minDate, to: at.slice(0, 10) }],
            cash: cash ? [{ currency: 'USD', amount: Math.round(cash * 100) / 100 }] : [],
            holdings: readHoldings(positions, instruments, known, at),
          },
          trades: readTrades(closed, instruments, known),
          // eToro's interface lists no dividends and no tax withheld. None are returned: that means
          // "not known" and must never be shown or taxed as no income.
          dividends: [],
          ...(unfinished ? { tradesIncomplete: true } : {}),
        };
      } catch (error) {
        return { ok: false, problem: error instanceof Refused ? error.problem : 'incomplete' };
      }
    }

    return {
      broker: 'etoro',
      fetch: fetchAll,
      // The one read that shows the keys work and the answer has the expected shape
      async test() {
        try {
          if (!/^[\x21-\x7e]{1,2000}$/.test(userKey)) return { ok: false, problem: 'badKey' };
          readPortfolio(await ask('portfolio'));
          return { ok: true };
        } catch (error) {
          return { ok: false, problem: error instanceof Refused ? error.problem : 'incomplete' };
        }
      },
    };
  };
}
