import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useDataMode } from '@/api/mode';
import { standInSwitch } from '@/book/current';
import { hasForeignFigures } from '@/components/tax/presentation';
import { useRomanianYear, useTaxRecords } from '@/components/tax/hooks';
import { useHoldingsMarket } from '@/income/queries';
import { price, shortDate } from '@/lib/format';
import { useSettings } from '@/state/settings';
import { tax } from '@/tax/app';
import { dayIn } from '@/tax/dates';
import { rulesFor } from '@/tax/rules';
import { nearYearEnd, worthALook } from './items';

/** The last day a sale counts, when closing a loss could lower this year's tax. */
function useLossDay() {
  const mode = useDataMode();
  const { countryRule } = useSettings();
  return useQuery({
    queryKey: ['real', 'worthLossDay', countryRule, standInSwitch.on()],
    enabled: mode === 'real',
    queryFn: async () => {
      const today = dayIn(new Date(), 'Europe/Bucharest');
      if (!nearYearEnd(today)) return null;
      const found = await tax.closeLoss(countryRule);
      const day = found?.positions.filter((p) => found.toZero[p.key]).map((p) => p.lastDay).sort()[0];
      return found && day ? { year: found.year, day } : null;
    },
  });
}

/** What is worth a look. Nothing while it is still being read. */
export function useWorthALook() {
  const holdings = useHoldingsMarket();
  const records = useTaxRecords();
  const lossDay = useLossDay();
  const year = useRomanianYear();

  const items = useMemo(() => {
    const d = holdings.data;
    if (!d) return [];
    const last = rulesFor(year - 1);
    const figures = records.data && hasForeignFigures(records.data.all.accounts, records.data.all.trades, records.data.inputs);
    return worthALook({
      accounts: d.accounts,
      market: d.market,
      now: d.at,
      declaration: last && figures ? { year: year - 1, by: last.declareBy } : null,
      lossDay: lossDay.data ?? null,
      money: price,
      date: (day) => shortDate(day),
    });
  }, [holdings.data, records.data, lossDay.data, year]);

  return { items, failed: holdings.isError, retry: () => holdings.refetch() };
}
