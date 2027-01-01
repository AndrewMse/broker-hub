import { useQuery } from '@tanstack/react-query';
import { useDataMode } from '@/api/mode';
import { book, standInSwitch } from '@/book/current';
import { loadMarket } from '@/book/market';
import { useSettings } from '@/state/settings';
import { pacedPrices } from './paced';

/** Your saved accounts with the prices to go with them, for your own accounts only. */
export function useHoldingsMarket() {
  const mode = useDataMode();
  const { currency } = useSettings();
  return useQuery({
    queryKey: ['real', 'holdingsMarket', currency, standInSwitch.on()],
    enabled: mode === 'real',
    queryFn: async () => {
      const accounts = await book.accounts();
      return { accounts, currency, market: await loadMarket(accounts, currency, pacedPrices), at: new Date() };
    },
  });
}
