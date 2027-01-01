import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { book, standInSwitch } from '@/book/current';
import { tax } from '@/tax/app';
import { romanianYear } from './presentation';

export function useRomanianYear() {
  const [year, setYear] = useState(() => romanianYear(new Date()));
  useEffect(() => {
    const update = () => setYear(romanianYear(new Date()));
    const subscription = AppState.addEventListener('change', update);
    const timer = setInterval(update, 30_000);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, []);
  return year;
}

export function useTaxRecords(enabled: boolean) {
  return useQuery({
    queryKey: ['real', 'taxRecords', standInSwitch.on()],
    enabled,
    queryFn: async () => {
      const [inputs, all] = await Promise.all([tax.inputs(), book.everything()]);
      return { inputs, all };
    },
  });
}
