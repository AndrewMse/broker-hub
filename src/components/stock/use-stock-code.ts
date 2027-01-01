import { useDataMode } from '@/api/mode';
import type { Holding } from '@/api/types';
import { useBookAccounts } from '@/api/queries';
import { stockCodeFor } from '@/news/model';

/**
 * The stock page a portfolio row opens: a real holding with a known Yahoo code. Null for sample
 * holdings and the rest, which keep their own page.
 */
export function useStockCode(holdings: Holding[]) {
  const mode = useDataMode();
  const accounts = useBookAccounts();
  return mode === 'real' ? stockCodeFor(holdings, accounts.data ?? []) : null;
}
