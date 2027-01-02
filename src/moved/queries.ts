import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useDataMode } from '@/api/mode';
import { book, standInSwitch } from '@/book/current';
import { pacedPrices } from '@/income/paced';
import { storage } from '@/lib/storage';
import { useSettings } from '@/state/settings';
import { dataSwitch } from '@/api/client';
import { keepPrices, loadMoveData, noneSaved, savedKey as key, type Saved } from './load';
import { refreshFigures, untilStale } from './refresh';
import { phoneDay, untilTomorrow } from './words';
import { movesOf } from './moves';

/** Only public prices are kept, never amounts. They go with the last account. */
const forget = () => {
  if (dataSwitch.mode === 'sample') storage.remove(key);
};
dataSwitch.subscribe(forget);
forget();

function readSaved(): Saved {
  try {
    const saved = JSON.parse(storage.get(key) ?? 'null') as Saved | null;
    return saved?.prices && saved.rates ? saved : noneSaved;
  } catch {
    return noneSaved;
  }
}

/** Runs `act` each time the app comes back to the front */
function useFront(act: () => void) {
  useEffect(() => {
    const state = AppState.addEventListener('change', (next) => {
      if (next === 'active') act();
    });
    return () => state.remove();
  }, [act]);
}

/** The phone's date, which moves on at midnight also when no new figures arrive */
export function useToday() {
  const [today, setToday] = useState(() => phoneDay(new Date()));
  const check = useCallback(() => setToday(phoneDay(new Date())), []);
  useFront(check);
  useEffect(() => {
    const timer = setTimeout(check, untilTomorrow(new Date()));
    return () => clearTimeout(timer);
  }, [today, check]);
  return today;
}

/** While the app is in front, Overview's total and what moved it are asked for again together every five minutes */
function useKeptFresh(arrived: number) {
  const client = useQueryClient();
  const refresh = useCallback(() => {
    if (arrived && AppState.currentState === 'active' && !untilStale(arrived, Date.now())) void refreshFigures(client);
  }, [arrived, client]);
  useFront(refresh);
  useEffect(() => {
    if (!arrived) return;
    const timer = setTimeout(refresh, untilStale(arrived, Date.now()) + 500);
    return () => clearTimeout(timer);
  }, [arrived, refresh]);
}

/** What moved your own total. Never asked for the sample. */
export function useMoves() {
  const mode = useDataMode();
  const { currency } = useSettings();
  const query = useQuery({
    queryKey: ['real', 'moves', currency, standInSwitch.on()],
    enabled: mode === 'real',
    queryFn: async () => {
      const accounts = await book.accounts();
      const data = await loadMoveData(accounts, currency, pacedPrices, readSaved(), new Date());
      // Asked again: the last account may have gone while Yahoo was answering
      keepPrices(storage, data.save, (await book.accounts()).length);
      return { moves: movesOf(accounts, data.known, data.rates), currency, savedFrom: data.savedFrom, unreached: data.unreached };
    },
  });
  useKeptFresh(Math.max(query.dataUpdatedAt, query.errorUpdatedAt));
  return query;
}
