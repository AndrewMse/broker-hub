import { useQuery } from '@tanstack/react-query';
import { book, connections } from '@/book/current';
import type { Connected } from '@/brokers/types';
import { useSettings } from '@/state/settings';
import { api } from './client';
import { useDataMode } from './mode';
import type { Range, Side } from './types';

/**
 * Every answer is filed under the mode it was asked in, so a sample answer can't turn up among real
 * ones. `keep` holds the last answer on screen while the next loads, within the same mode only.
 */
function useData<T>(key: readonly unknown[], ask: () => Promise<T>, { keep = false, enabled = true } = {}) {
  const mode = useDataMode();
  return useQuery<T, Error, T, readonly unknown[]>({
    queryKey: [mode, ...key],
    queryFn: ask,
    enabled: enabled && mode !== 'finding',
    placeholderData: (previous, query) => (keep && query?.queryKey[0] === mode ? previous : undefined),
  });
}

export function usePortfolio() {
  const { currency } = useSettings();
  return useData(['portfolio', currency], () => api.portfolio(currency));
}

export function useMarkets() {
  return useData(['markets'], () => api.markets());
}

export function useInstrument(id: string) {
  const { currency } = useSettings();
  return useData(['instrument', id, currency], () => api.instrument(id, currency));
}

export function useBrokerAccounts() {
  const { currency } = useSettings();
  return useData(['brokers', currency], () => api.brokers(currency));
}

export function useHistory(key: string, range: Range) {
  const { currency } = useSettings();
  return useData(['history', key, range, currency], () => api.history(key, range, currency), { keep: true });
}

export function useTradePreview(instrumentId: string, side: Side, amount: number) {
  const { currency } = useSettings();
  return useData(['preview', instrumentId, side, amount, currency], () => api.previewTrade({ instrumentId, side, amount, currency }), {
    keep: true,
    enabled: amount > 0,
  });
}

export function useExposure() {
  const { currency } = useSettings();
  return useData(['exposure', currency], () => api.exposure(currency));
}

export function useOptionsBook() {
  const { currency } = useSettings();
  return useData(['options', currency], () => api.options(currency));
}

export function usePremiumIncome() {
  const { currency } = useSettings();
  return useData(['premium', currency], () => api.premiumIncome(currency));
}

export function useCalendar() {
  const { currency } = useSettings();
  return useData(['calendar', currency], () => api.calendar(currency));
}

export function useWheels() {
  const { currency } = useSettings();
  return useData(['wheels', currency], () => api.wheels(currency));
}

export function useDividendProjection() {
  const { currency } = useSettings();
  return useData(['dividendProjection', currency], () => api.dividendProjection(currency));
}

export function useTaxYear(year: number) {
  const { currency, countryRule } = useSettings();
  return useData(['tax', year, currency, countryRule], () => api.taxYear(currency, year, countryRule), { keep: true });
}

/** The saved accounts as they are, for typing in and editing. */
export function useBookAccounts() {
  return useData(['bookAccounts'], () => book.accounts());
}

export function useConnectionStatus(broker: Connected) {
  return useData(['connection', broker], () => connections.status(broker));
}
