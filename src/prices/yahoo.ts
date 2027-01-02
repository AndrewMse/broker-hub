import { maxNewsSize, readNews } from './news.ts';
import { askYahoo } from './pace.ts';
import { closeFrom, factsOf, majorCurrency, quoteOf, readChart, readSearch, inZone, unitsPerMajor, type Chart } from './parse.ts';
import type { Prices, Problem, Result } from './types.ts';

const base = 'https://query1.finance.yahoo.com';
/** Yahoo answers 429 without a browser's User-Agent, and also to a long one it doesn't believe. */
const userAgent = 'Mozilla/5.0';
const keepMs = 5 * 60_000;
const limitMs = 15_000;
const dayMs = 86_400_000;

const codes = /^[A-Za-z0-9^][A-Za-z0-9.^=-]{0,23}$/;
const dates = /^\d{4}-\d{2}-\d{2}$/;

type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal; credentials: 'omit' }) => Promise<{
  status: number;
  json(): Promise<unknown>;
  text?(): Promise<string>;
  headers?: { get(name: string): string | null };
}>;

const fail = (problem: Problem) => ({ ok: false, problem }) as const;
/** Yahoo's 400 for a range of days without a single price. Only `closeOn` and `leiFor` ask for one. */
const noPricesThen = { ok: false, problem: 'unreadable', empty: true } as const;

/** The code and words of Yahoo's own error reply; nothing when the body is something else. */
async function errorOf(response: Awaited<ReturnType<Fetch>>) {
  try {
    const body = (await response.json()) as { chart?: { error?: { code?: unknown; description?: unknown } } } | null;
    return body?.chart?.error ?? {};
  } catch {
    return {};
  }
}

export function createPrices({ fetch, now }: { fetch: Fetch; now: () => number }): Prices {
  const charts = new WeakMap<object, Result<Chart>>();
  const kept = new Map<string, { until: number; answer: Promise<Result<unknown>> }>();

  async function request(url: string, bounded = false): Promise<Result<unknown> & { empty?: true }> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), limitMs);
    try {
      let response;
      try {
        response = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: stop.signal, credentials: 'omit' });
      } catch {
        return fail('offline');
      }
      // Any other 404 is the service's trouble: it must not pass for a stock that is gone
      if (response.status === 404) return fail((await errorOf(response)).code === 'Not Found' ? 'notFound' : 'busy');
      if (response.status === 400 && String((await errorOf(response)).description).startsWith("Data doesn't exist for startDate")) return noPricesThen;
      if (response.status === 429 || response.status >= 500) return fail('busy');
      if (response.status !== 200) return fail('unreadable');
      try {
        if (bounded) {
          if (!response.text || Number(response.headers?.get('content-length')) > maxNewsSize) return fail('unreadable');
          const body = await response.text();
          if (body.length > maxNewsSize) return fail('unreadable');
          return { ok: true, value: JSON.parse(body) as unknown };
        }
        return { ok: true, value: await response.json() };
      } catch {
        return fail(stop.signal.aborted ? 'offline' : 'unreadable');
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Good answers are kept for five minutes, and a request already on its way is shared. */
  function get(url: string, news = false): Promise<Result<unknown>> {
    const hit = kept.get(url);
    // Kept for longer than that means the phone's clock has been moved back since
    if (hit && (hit.until === Infinity || (hit.until > now() && hit.until <= now() + keepMs))) return hit.answer;
    if (kept.size > 200) kept.clear();
    const entry = { until: Infinity, answer: news ? askYahoo(() => request(url, true)) : request(url) };
    kept.set(url, entry);
    entry.answer.then((result) => {
      if (kept.get(url) !== entry) return;
      if (result.ok) entry.until = now() + keepMs;
      else kept.delete(url);
    });
    return entry.answer;
  }

  async function chart(code: string, query: string): Promise<Result<Chart> & { empty?: true }> {
    if (!codes.test(code)) return fail('notFound');
    const url = `${base}/v8/finance/chart/${encodeURIComponent(code)}?${query}`;
    const answer = await get(url);
    if (!answer.ok) return answer;
    // The same answer is asked about many times while it is kept, and a year of days takes time to read
    const known = charts.get(answer);
    if (known) return known;
    const read = readChart(answer.value);
    charts.set(answer, read);
    // Trying again must ask again
    if (!read.ok && read.problem === 'unreadable') kept.delete(url);
    return read;
  }

  const seconds = (ms: number) => Math.floor(ms / 1000);

  /** The latest rate: the live price, or a daily close when that is from a later day. */
  async function latest(pair: string): Promise<Result<{ rate: number; at: string }>> {
    const c = await chart(pair, 'range=1mo&interval=1d');
    if (!c.ok) return c;
    const { price, priceTime, bars, timezone } = c.value;
    const bar = bars.filter((b) => b.close !== null).at(-1);
    const priceDate = priceTime === null ? '' : inZone(priceTime, timezone).date;
    if (bar && (price === null || bar.date > priceDate)) return { ok: true, value: { rate: bar.close!, at: `${bar.date}T00:00:00.000Z` } };
    if (price === null || priceTime === null) return fail('unreadable');
    return { ok: true, value: { rate: price, at: new Date(priceTime * 1000).toISOString() } };
  }

  return {
    async search(text) {
      const q = text.trim().slice(0, 60);
      if (!q) return { ok: true, value: [] };
      const answer = await get(`${base}/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=12&newsCount=0`);
      return answer.ok ? readSearch(answer.value) : answer;
    },

    async quote(code) {
      const c = await chart(code, 'range=1mo&interval=1d&events=splits');
      return c.ok ? quoteOf(c.value) : c;
    },

    async facts(code) {
      // "splits" with an s: Yahoo leaves out what it doesn't recognise, without an error
      const c = await chart(code, 'range=1y&interval=1d&events=div,splits');
      return c.ok ? factsOf(c.value, now()) : c;
    },

    async closeOn(code, date) {
      if (!dates.test(date)) return fail('notFound');
      const at = Date.parse(`${date}T00:00:00Z`);
      // A year before, so that a long halt still leaves a last close, and everything since: trading may resume long after, and later
      // sessions are what allow settling by hand. Whole days, so that answers can be kept.
      const until = Math.max(at + 14 * dayMs, Math.ceil(now() / dayMs) * dayMs);
      const c = await chart(code, `period1=${seconds(at - 370 * dayMs)}&period2=${seconds(until)}&interval=1d&events=splits`);
      if (c.ok) return closeFrom(c.value, date, now());
      // No price in all that time is an answer too
      return c.empty ? fail('notYet') : c;
    },

    async rate(from, to) {
      const a = majorCurrency(from);
      const b = majorCurrency(to);
      // A rate asked for in pence is a hundredth of the rate for pounds
      const scale = unitsPerMajor(to) / unitsPerMajor(from);
      if (a === b) return { ok: true, value: { rate: scale, at: new Date(now()).toISOString() } };
      const found = await latest(`${a}${b}=X`);
      return found.ok ? { ok: true, value: { rate: found.value.rate * scale, at: found.value.at } } : found;
    },

    async leiFor(currency, year) {
      const from = `${year}-01-01`;
      const to = `${year}-12-31`;
      const code = majorCurrency(currency);
      if (Date.parse(`${from}T00:00:00Z`) > now()) return fail('notYet');
      if (code === 'RON') return { ok: true, value: { average: 1, from, to } };
      // Explicit dates: "ytd" has returned nothing for some currencies
      const c = await chart(`${code}RON=X`, `period1=${seconds(Date.parse(`${from}T00:00:00Z`) - 2 * dayMs)}&period2=${seconds(Date.parse(`${to}T00:00:00Z`) + 2 * dayMs)}&interval=1d`);
      if (!c.ok) return c.empty ? fail('notFound') : c;
      const days = c.value.bars.filter((b) => b.date >= from && b.date <= to && b.close !== null);
      if (!days.length) return fail('notFound');
      return {
        ok: true,
        value: { average: days.reduce((s, d) => s + d.close!, 0) / days.length, from: days[0].date, to: days[days.length - 1].date },
      };
    },

    async news(requested) {
      const codesAsked = [...new Set(requested)];
      const answers = await Promise.all(codesAsked.map(async (code) => {
        if (!codes.test(code)) return fail('notFound');
        const url = `${base}/v1/finance/search?q=${encodeURIComponent(code)}&quotesCount=0&newsCount=6`;
        const answer = await get(url, true);
        if (!answer.ok) return answer;
        const read = readNews(answer.value, code, now());
        if (!read.ok) kept.delete(url);
        return read;
      }));
      const failed = codesAsked.filter((_, i) => !answers[i].ok);
      const failure = answers.find((answer) => !answer.ok);
      if (failure && failed.length === codesAsked.length) return failure;
      return { ok: true, value: { stories: answers.flatMap((answer) => (answer.ok ? answer.value : [])), failed } };
    },
  };
}
