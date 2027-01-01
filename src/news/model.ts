import type { BrokerId } from '../api/types.ts';
import type { BookAccount, BookHolding } from '../book/types.ts';
import { number } from '../lib/format.ts';
import type { Story } from '../prices/types.ts';
import { cleanCode, validCode } from '../watchlist/model.ts';
import type { WatchedStock } from '../watchlist/model.ts';

export interface NewsStock {
  code: string;
  name: string;
  /** "You own 400 shares", or null for a stock that is only watched */
  held: string | null;
  watched: boolean;
}

export interface MergedStory extends Story {
  /** Every stock the story came up for, held ones first */
  codes: string[];
}

const codeOf = (holding: BookHolding) => {
  const code = holding.code ? cleanCode(holding.code) : '';
  return validCode(code) ? code : null;
};

const count = (n: number, one: string) => `${number(n, 4)} ${one}${n === 1 ? '' : 's'}`;

function heldText(holdings: BookHolding[]) {
  const total = (pick: (h: BookHolding) => boolean) => holdings.filter(pick).reduce((sum, h) => sum + h.qty, 0);
  const shares = total((h) => !h.option && h.form !== 'cfd' && h.form !== 'crypto');
  const cfd = total((h) => !h.option && h.form === 'cfd');
  const coins = total((h) => !h.option && h.form === 'crypto');
  const sold = (kind: 'put' | 'call') => -total((h) => h.option?.kind === kind && h.qty < 0);
  const options = (['put', 'call'] as const).flatMap((kind) => (sold(kind) > 0 ? [count(sold(kind), `${kind} option`)] : []));

  const parts = [
    shares > 0 ? `own ${count(shares, 'share')}` : '',
    coins > 0 ? `own ${count(coins, 'coin')}` : '',
    shares < 0 ? `have ${count(-shares, 'share')} sold short` : '',
    cfd > 0 ? `hold a CFD on ${count(cfd, 'share')}` : '',
    cfd < 0 ? `have a CFD selling ${count(-cfd, 'share')}` : '',
    options.length ? `sold ${options.join(' and ')}` : '',
  ].filter(Boolean);
  return parts.length ? `You ${parts.join(' and ')}` : null;
}

/** Stocks owned or with sold options, by code, then the rest of the watchlist in its own order. */
export function newsStocks(accounts: readonly BookAccount[], watchlist: readonly WatchedStock[]): NewsStock[] {
  const byCode = new Map<string, BookHolding[]>();
  for (const holding of accounts.flatMap((a) => a.holdings)) {
    const code = codeOf(holding);
    if (code) byCode.set(code, [...(byCode.get(code) ?? []), holding]);
  }
  const watched = new Map(watchlist.map((stock) => [stock.code, stock]));
  const held = [...byCode].sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([code, holdings]): NewsStock[] => {
    const text = heldText(holdings);
    if (!text) return [];
    const name = watched.get(code)?.name ?? holdings.find((h) => !h.option)?.name ?? code;
    return [{ code, name, held: text, watched: watched.has(code) }];
  });
  const owned = new Set(held.map((stock) => stock.code));
  return [...held, ...watchlist.filter((stock) => !owned.has(stock.code)).map((stock) => ({ code: stock.code, name: stock.name, held: null, watched: true }))];
}

/**
 * One line per story, newest first: those about something held, then the others. Rows that share an id or a link, directly
 * or through other rows, are one story. It shows the newest of them, so the order they arrived in doesn't matter.
 */
export function mergeStories(stocks: readonly NewsStock[], byCode: ReadonlyMap<string, readonly Story[]>) {
  const groups = new Map<string, Story[]>();
  for (const stock of stocks) {
    for (const story of byCode.get(stock.code) ?? []) {
      const keys = [`id:${story.id}`, `link:${story.url}`];
      const joined = new Set(keys.flatMap((key) => (groups.has(key) ? [groups.get(key)!] : [])));
      const rows = [...[...joined].flat(), { ...story, code: stock.code }];
      for (const row of rows) {
        groups.set(`id:${row.id}`, rows);
        groups.set(`link:${row.url}`, rows);
      }
    }
  }
  const order = (a: Story, b: Story) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id) || a.url.localeCompare(b.url) ||
    a.title.localeCompare(b.title) || a.source.localeCompare(b.source);
  const merged = [...new Set(groups.values())].map((rows) => {
    const about = stocks.filter((stock) => rows.some((row) => row.code === stock.code));
    const [first] = [...rows].sort(order);
    return { story: { ...first, code: about[0].code, codes: about.map((s) => s.code) } as MergedStory, held: about.some((s) => s.held) };
  }).sort((a, b) => order(a.story, b.story));
  return { held: merged.filter((m) => m.held).map((m) => m.story), watched: merged.filter((m) => !m.held).map((m) => m.story) };
}

export function ageOf(at: string, now: number) {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'Just now';
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.floor(minutes / 60), 'hour'] : [Math.floor(minutes / 1440), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

/** The Yahoo code of a portfolio row: its shares' code, else the stock under its options. */
export function stockCodeFor(rows: readonly { brokerId: BrokerId; id: string }[], accounts: readonly BookAccount[]) {
  const holdings = rows.flatMap((row) => accounts.find((a) => a.broker === row.brokerId)?.holdings.find((h) => h.id === row.id) ?? []);
  const ordered = [...holdings.filter((h) => !h.option), ...holdings.filter((h) => h.option)];
  return ordered.map(codeOf).find((code) => code !== null) ?? null;
}
