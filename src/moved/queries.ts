import { useQuery } from '@tanstack/react-query';
import { useDataMode } from '@/api/mode';
import { book, standInSwitch } from '@/book/current';
import { pacedPrices } from '@/income/paced';
import { storage } from '@/lib/storage';
import { useSettings } from '@/state/settings';
import { loadMoveData, noneSaved, type Saved } from './load';
import { movesOf } from './moves';

/** Only public prices are kept, never amounts */
const key = 'moved.prices.v1';

function readSaved(): Saved {
  try {
    const saved = JSON.parse(storage.get(key) ?? 'null') as Saved | null;
    return saved?.prices && saved.rates ? saved : noneSaved;
  } catch {
    return noneSaved;
  }
}

/** What moved your own total. Never asked for the sample. */
export function useMoves() {
  const mode = useDataMode();
  const { currency } = useSettings();
  return useQuery({
    queryKey: ['real', 'moves', currency, standInSwitch.on()],
    enabled: mode === 'real',
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const accounts = await book.accounts();
      const data = await loadMoveData(accounts, currency, pacedPrices, readSaved(), new Date());
      storage.set(key, JSON.stringify(data.save));
      return { moves: movesOf(accounts, data.known, data.rates), currency, savedFrom: data.savedFrom, unreached: data.unreached };
    },
  });
}
