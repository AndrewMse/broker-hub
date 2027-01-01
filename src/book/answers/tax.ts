import type { Api } from '@/api/contract';
import { tax } from '@/tax/app';

/** Real tax figures, in lei whatever the display currency. */
export const taxAnswers = (): Partial<Api> => ({
  taxYear: (_currency, year, rule) => tax.year(year, rule),
});
