import { useQueries, useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { dataSwitch } from '@/api/client';
import { useDataMode } from '@/api/mode';
import { standInSwitch } from '@/book/current';
import { savedBook } from '@/book/store';
import { prices } from '@/prices';
import { cleanCode, validCode } from '@/watchlist/model';
import { marketQueryOptions, PriceError, priceResult } from '@/watchlist/queries';
import { askYahoo } from '@/watchlist/requests';

export function useFindFacts(codes: readonly string[]) {
  const mode = useDataMode();
  return useQueries({
    queries: codes.map((code) => ({
      ...marketQueryOptions,
      queryKey: [mode, 'stockFacts', code],
      enabled: validCode(code),
      queryFn: ({ signal }: { signal: AbortSignal }) => askYahoo(async () => {
        if (signal.aborted) throw new Error('This lookup was replaced by a newer one.');
        const data = priceResult(await prices.facts(code));
        if (cleanCode(data.listing.code) !== code) throw new PriceError('notFound', 'Yahoo couldn’t find this exact stock code.');
        return data;
      }),
    })),
  });
}

export function useFindSearch(text: string) {
  const mode = useDataMode();
  return useQuery({
    ...marketQueryOptions,
    queryKey: [mode, 'findSearch', text],
    enabled: !!text,
    queryFn: ({ signal }) => askYahoo(async () => {
      if (signal.aborted) throw new Error('This lookup was replaced by a newer one.');
      return priceResult(await prices.search(text), 'Couldn’t read the search results.').filter((item) => validCode(item.code));
    }),
  });
}

export function useFindAccounts() {
  const mode = useDataMode();
  const invented = useSyncExternalStore(dataSwitch.subscribe, standInSwitch.on, standInSwitch.on);
  const enabled = mode === 'real' && !invented;
  const accounts = useQuery({
    queryKey: [mode, 'findAccounts', enabled],
    enabled,
    queryFn: () => savedBook.accounts(),
    refetchOnMount: 'always',
  });
  return { data: enabled ? accounts.data ?? [] : [], pending: enabled && accounts.isPending, failed: enabled && accounts.isError };
}
