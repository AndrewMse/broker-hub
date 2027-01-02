import type { Result, Story } from './types.ts';

export const maxNewsSize = 256 * 1024;
const entities: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };

function text(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit) return '';
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (whole, entity: string) => {
    const token = entity.toLowerCase();
    if (!token.startsWith('#')) return entities[token] ?? whole;
    const hex = token.startsWith('#x');
    const n = parseInt(token.slice(hex ? 2 : 1), hex ? 16 : 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : whole;
  }).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
}

export function httpsArticle(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 2048 &&
    /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?:[/?#][^\s\\\u0000-\u001f\u007f]*)?$/i.test(value);
}

export function readNews(value: unknown, code: string, now: number): Result<Story[]> {
  const rows = (value as { news?: unknown } | null)?.news;
  if (!Array.isArray(rows) || rows.length > 20) return { ok: false, problem: 'unreadable' };
  // Videos and the like are left out; only a story that can't be read counts against the answer
  const wanted = rows.filter((row) => !row || typeof row !== 'object' || row.type === 'STORY' || typeof row.type !== 'string');
  // A search also finds stories about others. Without any stocks named it can't be told, so those stay.
  const elsewhere = (row: any) => Array.isArray(row?.relatedTickers) && row.relatedTickers.length > 0 &&
    !row.relatedTickers.some((t: unknown) => typeof t === 'string' && t.toUpperCase() === code.toUpperCase());
  const about = wanted.filter((row) => !elsewhere(row));
  const stories = about.flatMap((row): Story[] => {
    if (!row || typeof row !== 'object' || row.type !== 'STORY') return [];
    const id = text(row.uuid, 100);
    const title = text(row.title, 500);
    const source = text(row.publisher, 120);
    const url = row.link;
    const time = row.providerPublishTime;
    if (!id || !title || !source || !httpsArticle(url) || !Number.isSafeInteger(time) ||
        time < 946684800 || time * 1000 > now + 300_000) return [];
    return [{ id, code, title, source, url, at: new Date(time * 1000).toISOString() }];
  });
  return stories.length || !about.length ? { ok: true, value: stories } : { ok: false, problem: 'unreadable' };
}
