import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataMode } from '@/api/mode';
import { prices } from '@/prices';
import type { Problem, Result } from '@/prices/types';
import { changeWatchlist, readWatchlist } from './store';
import { cleanCode } from './model';
import { askYahoo, priceKeepMs } from './requests';

export class PriceError extends Error {
  constructor(public readonly problem: Problem, message: string) {
    super(message);
  }
}

export function priceResult<T>(result: Result<T>, unreadable = 'Yahoo didn’t send a price.'): T {
  if (result.ok) return result.value;
  const messages: Record<Problem, string> = {
    offline: 'Can’t reach Yahoo. Check your internet connection.',
    notFound: 'Yahoo couldn’t find this stock.',
    busy: 'Yahoo is busy. Try again in a moment.',
    unreadable,
    notYet: 'A price isn’t available yet.',
  };
  throw new PriceError(result.problem, messages[result.problem]);
}

export const marketQueryOptions = { staleTime: priceKeepMs, gcTime: priceKeepMs * 2, retry: false } as const;

export function useWatchlist() {
  const mode = useDataMode();
  return useQuery({ queryKey: [mode, 'watchlist'], queryFn: readWatchlist, enabled: mode !== 'finding' });
}

export function useEditWatchlist() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: changeWatchlist,
    onSuccess: () => client.invalidateQueries({ predicate: (query) => query.queryKey[1] === 'watchlist' }),
  });
}

export const askQuote = (code: string) => askYahoo(async () => {
  const quote = priceResult(await prices.quote(code));
  if (cleanCode(quote.listing.code) !== code) throw new PriceError('notFound', 'Yahoo couldn’t find this exact stock code.');
  return quote;
});
