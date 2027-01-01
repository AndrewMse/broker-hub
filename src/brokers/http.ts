/**
 * The only way a connection talks to a broker: GET, with a time limit. It never throws, so no error
 * message, which could hold an address with a key in it, gets further than here.
 *
 * A redirect is never followed: iOS would send the key headers on to whatever address it names.
 * `redirect: 'manual'` stops that in `expo/fetch` only, so use no other fetch for brokers.
 */
export type Fetch = (
  url: string,
  init: { method: 'GET'; headers: Record<string, string>; signal: AbortSignal; credentials: 'omit'; redirect: 'manual' },
) => Promise<{ status: number; text(): Promise<string> }>;

export async function get(fetch: Fetch, url: string, headers: Record<string, string>, limitMs = 30_000): Promise<{ status: number; text: string } | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), limitMs);
  try {
    const answer = await fetch(url, { method: 'GET', headers, signal: stop.signal, credentials: 'omit', redirect: 'manual' });
    return { status: answer.status, text: await answer.text() };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
