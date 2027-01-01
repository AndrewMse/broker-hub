import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useDataMode } from '@/api/mode';
import { prices } from '@/prices';
import type { Story } from '@/prices/types';
import { PriceError, priceResult, useWatchlist } from '@/watchlist/queries';
import { useBookAccounts } from '@/api/queries';
import { newsStocks } from './model';

/** The time, looked at again on coming to the screen and every minute */
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  useFocusEffect(useCallback(() => setNow(Date.now()), []));
  return now;
}

/** The stocks the news is about. Sample holdings are never claimed as held. */
export function useNewsStocks() {
  const mode = useDataMode();
  const watch = useWatchlist();
  const accounts = useBookAccounts();
  const real = mode !== 'sample';
  const stocks = newsStocks(real ? (accounts.data ?? []) : [], watch.data ?? []);
  const pending = mode === 'finding' || watch.isPending || (real && accounts.isPending);
  return { stocks, pending, watch, accounts, holdingsFailed: real && accounts.isError };
}

const newsKeepMs = 5 * 60_000;

/** One answer per stock, so one failing leaves the others, and what was loaded stays with its time. */
export function useStories(codes: readonly string[]) {
  const mode = useDataMode();
  const queries = useQueries({
    queries: codes.map((code) => ({
      queryKey: [mode, 'news', code],
      queryFn: async () => priceResult(await prices.news([code]), 'Couldn’t read the news from Yahoo.').stories,
      enabled: mode !== 'finding',
      staleTime: newsKeepMs,
      gcTime: Infinity,
      retry: false,
    })),
  });
  // Coming back to a screen asks again for what has aged or failed
  const client = useQueryClient();
  useFocusEffect(useCallback(() => {
    void client.refetchQueries({ queryKey: [mode, 'news'], type: 'active', stale: true }, { cancelRefetch: false });
  }, [client, mode]));
  const byCode = new Map<string, Story[]>(codes.map((code, i) => [code, queries[i].data ?? []]));
  const failed = codes.filter((_, i) => queries[i].isError);
  const kept = queries.filter((q) => q.isError && q.data?.length).map((q) => q.dataUpdatedAt);
  return {
    byCode,
    failed,
    /** When the stories still shown for the failed stocks were loaded */
    keptFrom: kept.length ? Math.min(...kept) : null,
    offline: failed.length === codes.length && codes.length > 0 &&
      queries.every((q) => q.error instanceof PriceError && q.error.problem === 'offline'),
    loading: queries.some((q) => q.isFetching),
    refetch: () => Promise.all(queries.map((q) => q.refetch())),
  };
}
