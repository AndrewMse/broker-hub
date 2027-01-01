export const watchlistLimit = 30;
const codePattern = /^[A-Z0-9][A-Z0-9.-]{0,23}$/;

export interface WatchedStock {
  code: string;
  name: string;
  exchange: string;
}

export const cleanCode = (text: string) => text.trim().toUpperCase();
export const validCode = (code: string) => codePattern.test(code);

export function whyNot(list: readonly WatchedStock[], code: string) {
  if (!validCode(code)) return 'That is not a stock code. Try a code like AAPL.';
  if (list.some((stock) => stock.code === code)) return `${code} is already on your watchlist.`;
  if (list.length >= watchlistLimit) return `A watchlist holds up to ${watchlistLimit} stocks. Remove one first.`;
  return null;
}

export function isWatchlist(value: unknown): value is WatchedStock[] {
  if (!Array.isArray(value) || value.length > watchlistLimit) return false;
  const seen = new Set<string>();
  for (const stock of value) {
    if (!stock || typeof stock !== 'object' || Object.keys(stock).length !== 3 ||
        typeof stock.code !== 'string' || !validCode(stock.code) || seen.has(stock.code) ||
        typeof stock.name !== 'string' || !stock.name.trim() || stock.name.length > 200 ||
        typeof stock.exchange !== 'string' || stock.exchange.length > 100) return false;
    seen.add(stock.code);
  }
  return true;
}

export type WatchlistEdit =
  | { kind: 'add'; stock: WatchedStock }
  | { kind: 'remove' | 'up' | 'down'; code: string };

export function editWatchlist(list: WatchedStock[], edit: WatchlistEdit): WatchedStock[] {
  if (edit.kind === 'add') {
    const stock = { ...edit.stock, code: cleanCode(edit.stock.code) };
    const reason = whyNot(list, stock.code);
    if (reason) throw new Error(reason);
    return [...list, stock];
  }
  const at = list.findIndex((stock) => stock.code === edit.code);
  if (at < 0) return list;
  if (edit.kind === 'remove') return list.filter((_, index) => index !== at);
  const to = at + (edit.kind === 'up' ? -1 : 1);
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}
