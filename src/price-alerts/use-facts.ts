import { useQuery } from '@tanstack/react-query';
import { useDataMode } from '@/api/mode';
import { prices } from '@/prices';
import { askYahoo } from '@/prices/pace';
import { cleanCode } from '@/watchlist/model';
import { marketQueryOptions, PriceError, priceResult } from '@/watchlist/queries';

/** The same answer the stock page asks for, so it is asked once. */
export function useStockFacts(code: string) {
  const mode = useDataMode();
  return useQuery({
    ...marketQueryOptions,
    queryKey: [mode, 'stockFacts', code],
    enabled: mode !== 'finding',
    queryFn: () => askYahoo(async () => {
      const data = priceResult(await prices.facts(code));
      if (cleanCode(data.listing.code) !== code) throw new PriceError('notFound', 'Yahoo couldn’t find this exact stock code.');
      return data;
    }),
  });
}
