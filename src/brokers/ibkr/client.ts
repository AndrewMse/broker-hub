import { get, type Fetch } from '../http.ts';
import type { Connection, ConnectProblem, Credentials } from '../types.ts';
import { readXml, type XmlElement } from '../xml.ts';
import { ibkrAddress } from './routes.ts';
import { readStatement } from './statement.ts';

type Keys = Extract<Credentials, { broker: 'ibkr' }>;

/** One request a second and ten a minute for each token */
const gapMs = 1100;
/** Slow retries while the report is being made */
const waits = [5_000, 10_000, 15_000, 20_000];

const problems: Record<number, ConnectProblem> = {
  1001: 'notReady', 1003: 'notReady', 1004: 'notReady', 1005: 'notReady', 1006: 'notReady', 1007: 'notReady', 1008: 'notReady',
  1009: 'notReady', 1010: 'incomplete', 1011: 'notAllowed', 1012: 'expiredKey', 1013: 'notAllowed', 1014: 'badKey',
  1015: 'badKey', 1016: 'notAllowed', 1017: 'notReady', 1018: 'busy', 1019: 'notReady', 1020: 'badKey', 1021: 'notReady',
};
/** 1003 is "not available", which asking again won't change */
const retried = [1001, 1004, 1005, 1006, 1007, 1008, 1009, 1018, 1019, 1021];

type Answer = { ok: true; root: XmlElement } | { ok: false; problem: ConnectProblem; code?: number };

export function createIbkr({ fetch, sleep, time }: { fetch: Fetch; sleep: (ms: number) => Promise<unknown>; time: () => number }) {
  let next = 0;

  async function ask(url: string, limitMs: number): Promise<Answer> {
    const wait = next - time();
    next = Math.max(time(), next) + gapMs;
    if (wait > 0) await sleep(wait);
    const answer = await get(fetch, url, { 'User-Agent': 'BrokerHub/1.0' }, limitMs);
    if (!answer) return { ok: false, problem: 'offline' };
    if (answer.status === 429 || answer.status >= 500) return { ok: false, problem: 'busy' };
    const root = answer.status === 200 ? readXml(answer.text) : null;
    if (!root) return { ok: false, problem: 'incomplete' };
    const value = (name: string) => root.children.find((c) => c.name === name)?.text ?? '';
    if (value('Status') === 'Fail' || value('Status') === 'Warn') {
      const code = Number(value('ErrorCode'));
      return { ok: false, problem: problems[code] ?? 'incomplete', code };
    }
    return { ok: true, root };
  }

  /** Asks again, slowly, while the answer is that it should be asked again. */
  async function patient(url: string, limitMs: number): Promise<Answer> {
    let answer = await ask(url, limitMs);
    for (const wait of waits) {
      if (answer.ok || !retried.includes(answer.code ?? 0)) break;
      await sleep(wait);
      answer = await ask(url, limitMs);
    }
    return answer;
  }

  async function report(keys: Keys, again = true): Promise<Answer> {
    const sent = await patient(ibkrAddress('SendRequest', keys.token, keys.queryNumber), 30_000);
    if (!sent.ok) return sent;
    const reference = sent.root.children.find((c) => c.name === 'ReferenceCode')?.text ?? '';
    if (sent.root.name !== 'FlexStatementResponse' || !/^\d{1,30}$/.test(reference)) return { ok: false, problem: 'incomplete' };
    await sleep(2_000);
    const got = await patient(ibkrAddress('GetStatement', keys.token, reference), 60_000);
    return !got.ok && got.code === 1017 && again ? report(keys, false) : got;
  }

  return (credentials: Keys): Connection => {
    const keys: Keys = { broker: 'ibkr', token: credentials.token.trim(), queryNumber: credentials.queryNumber.trim() };

    const fetchAll: Connection['fetch'] = async () => {
      // The query has its own period, so "since" isn't needed: trades and dividends count once by id
      if (!/^[A-Za-z0-9]{1,64}$/.test(keys.token) || !/^\d{1,20}$/.test(keys.queryNumber)) return { ok: false, problem: 'badKey' };
      try {
        const answer = await report(keys);
        if (!answer.ok) return { ok: false, problem: answer.problem };
        const read = readStatement(answer.root);
        return read ? { ok: true, ...read } : { ok: false, problem: 'incomplete' };
      } catch {
        return { ok: false, problem: 'incomplete' };
      }
    };

    return {
      broker: 'ibkr',
      fetch: fetchAll,
      // A test reads the whole report: only that shows whether the query has what is needed
      async test() {
        const answer = await fetchAll(null);
        return answer.ok ? { ok: true } : answer;
      },
    };
  };
}
