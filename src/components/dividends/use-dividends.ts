import { useQuery } from '@tanstack/react-query';
import { useDataMode } from '@/api/mode';
import { dividendCodes } from '@/book/answers/calendar';
import { book, standInSwitch } from '@/book/current';
import { loadMarket } from '@/book/market';
import { pacedPrices } from '@/income/paced';
import { useSettings } from '@/state/settings';
import { tax } from '@/tax/app';
import { dayIn } from '@/tax/dates';
import { expectedOf } from '../../dividends/expected';
import { receivedOf } from '../../dividends/received';

/** Dividends received and expected, for your own accounts only. */
export function useDividends() {
  const mode = useDataMode();
  const { currency } = useSettings();
  return useQuery({
    queryKey: ['real', 'dividends', currency, standInSwitch.on()],
    enabled: mode === 'real',
    queryFn: async () => {
      const [data, inputs] = await Promise.all([book.everything(), tax.inputs()]);
      const facts = new Map(await Promise.all(dividendCodes(data.accounts).map(async (code) => [code, await pacedPrices.facts(code)] as const)));
      const paidIn = [...data.dividends, ...inputs.dividends].map((d) => d.currency);
      const market = await loadMarket(data.accounts, currency, pacedPrices, paidIn);
      return {
        currency,
        accounts: data.accounts.length,
        received: receivedOf({ ...data, inputs }, currency, market.rates, dayIn(new Date(), 'Europe/Bucharest')),
        expected: expectedOf(data.accounts, facts, market, currency),
        /** Something couldn't be looked up that may work next time */
        unreached: market.unreached || [...facts.values()].some((f) => !f.ok && f.problem !== 'notFound'),
      };
    },
  });
}
