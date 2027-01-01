import type { BookHolding } from './types.ts';

/**
 * Which holdings are the same company: the same ISIN, otherwise exactly the same listing. A broker
 * that gives no ISIN joins one that does through the listing. Returns each holding's group. Pure.
 */
export function groupKeys(holdings: BookHolding[]): (h: BookHolding) => string {
  const byCode = new Map<string, Set<string>>();
  for (const h of holdings) {
    if (h.code && h.isin) byCode.set(h.code, (byCode.get(h.code) ?? new Set()).add(h.isin));
  }
  return (h) => {
    if (h.isin) return h.isin;
    if (!h.code) return h.id;
    const isins = byCode.get(h.code);
    return isins?.size === 1 ? [...isins][0] : h.code;
  };
}
