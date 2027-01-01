import type { RealTaxYear, TaxGap, TaxInputs } from '../../api/types.ts';
import { dayIn } from '../../tax/dates.ts';

export type KnownYear = Extract<RealTaxYear, { known: true }>;
export const romanianYear = (now: Date) => Number(dayIn(now, 'Europe/Bucharest').slice(0, 4));
export const lei = (value: number) => `${value.toLocaleString('en-GB', { maximumFractionDigits: 2 })} lei`;
export const brokerName = { ibkr: 'Interactive Brokers', etoro: 'eToro', xtb: 'XTB' };
export const ruleName = { issuer: 'Company’s country', broker: 'Broker’s country' };
export const omitted = { gain: 'Gains', loss: 'Losses', dividends: 'Dividends', withheld: 'Tax withheld' };
export const xtbNote = 'XTB isn’t included.';
export const estimateNote = 'Estimate only. Rates come from secondary sources. Check with an accountant.';

export function availableYears(current: number, rules: number[], dates: string[], inputs?: TaxInputs) {
  return [...new Set([current, ...rules, ...dates.map((date) => Number(date.slice(0, 4))),
    ...inputs?.statements.flatMap((row) => [Number(row.from.slice(0, 4)), Number(row.to.slice(0, 4))]) ?? [],
    ...inputs?.losses.map((row) => row.year) ?? [], ...inputs?.dividends.map((row) => row.year) ?? [],
    ...inputs?.otherIncome.map((row) => row.year) ?? [], ...inputs?.rates.map((row) => row.year) ?? [],
  ])].filter((year) => Number.isInteger(year) && year >= 2000 && year <= current).sort((a, b) => b - a);
}

export function describeGap(gap: TaxGap): string {
  switch (gap.code) {
    case 'xtbNotIncluded': return xtbNote;
    case 'secondarySources': return estimateNote;
    case 'etoroNoDividends': return gap.typed ? 'eToro dividends use the amounts you entered. Check that they cover the whole year.' : 'eToro doesn’t provide dividend amounts. Enter them, or enter zero if there were none.';
    case 'unknownResult': return `${brokerName[gap.broker]}: the gain or loss is missing for ${gap.count} closed trades.`;
    case 'unknownFee': return `${brokerName[gap.broker]}: fees are missing for ${gap.count} closed trades.`;
    case 'coverage': {
      const broker = brokerName[gap.broker];
      if (gap.status === 'none') return `${broker}: no confirmed history for this year.`;
      return `${broker}: ${gap.status === 'whole' ? 'full year' : gap.status === 'soFar' ? 'year so far' : 'part of the year'}, ${gap.from} to ${gap.to}${gap.statement ? ' (includes a statement)' : ''}.`;
    }
    case 'brokerFigures': return `${gap.count} trades use the broker’s gain or loss. The purchase history needed to work out the average cost is missing.`;
    case 'unknownCountry': return `The country is unknown for ${gap.count} entries.`;
    case 'unknownKind': return `${gap.items.length} holdings have an unknown kind. They’re counted as shares for this estimate.`;
    case 'missingRate': return `Exchange rates are missing for ${gap.currencies.join(', ')}.`;
    case 'otherIncomeNotTyped': return 'Other income for CASS is unanswered. Enter zero if there was none.';
    case 'treatyUnknown': return `The limit on foreign dividend tax credit is unknown for ${gap.countries.join(', ')}. Check the credit with an accountant.`;
    case 'usOverWithheld': return 'The US withheld more dividend tax than the app allows as a credit.';
    case 'carriedUnchecked': return `The app couldn’t check whether losses were already used in ${gap.years.join(', ')}.`;
    case 'carriedAndCass': return `If earlier losses also reduce CASS income, the estimate using the available figures is ${lei(gap.contribution)}.`;
  }
}

export function taxNeedsReview(year: KnownYear) {
  return year.leftOut.length > 0 || year.gaps.some((gap) => {
    switch (gap.code) {
      case 'xtbNotIncluded': case 'otherIncomeNotTyped': case 'carriedAndCass': case 'secondarySources': return false;
      case 'coverage': return gap.status === 'none' || gap.status === 'part';
      case 'etoroNoDividends': return !gap.typed;
      default: return true;
    }
  });
}
