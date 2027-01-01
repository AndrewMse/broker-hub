import type { PendingSplit } from '../book/splits.ts';
import type { BookHolding } from '../book/types.ts';

const monthNames = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function formatSplitRatio(ratio: number): string {
  if (Number.isInteger(ratio) && ratio > 1) {
    return `split ${ratio} for 1`;
  }
  const inverse = 1 / ratio;
  if (ratio > 0 && ratio < 1 && Math.abs(inverse - Math.round(inverse)) < 1e-6) {
    return `reverse-split 1 for ${Math.round(inverse)}`;
  }
  for (const denom of [2, 3, 4, 5, 8, 10]) {
    const numer = ratio * denom;
    if (Math.abs(numer - Math.round(numer)) < 1e-6) {
      return `split ${Math.round(numer)} for ${denom}`;
    }
  }
  return `split ${Number(ratio.toFixed(4))} for 1`;
}

function formatSplitDay(isoDate: string, currentYear?: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = monthNames[Number(match[2]) - 1];
  const day = Number(match[3]);
  if (!month) return isoDate;
  return currentYear === undefined || year === currentYear ? `${day} ${month}` : `${day} ${month} ${year}`;
}

function formatQty(value: number): string {
  const abs = Math.abs(value);
  return Number.isInteger(abs) ? String(abs) : String(Number(abs.toFixed(6)));
}

export interface SplitPromptCopy {
  question: string;
  confirmLabel: string;
  beforeShares: string;
  afterShares: string;
}

/**
 * Plain-language question for a split after typed-in data, matching:
 * "Apple split 4 for 1 on 9 June. You typed 10 shares before that. Change to 40?"
 */
export function describePendingSplit(
  pending: PendingSplit,
  holding: Pick<BookHolding, 'qty' | 'form'> | undefined,
  currentYear?: number,
): SplitPromptCopy {
  const splitWords = formatSplitRatio(pending.ratio);
  const onDay = formatSplitDay(pending.date, currentYear);
  const unit = holding?.form === 'option' ? 'contracts' : 'shares';
  const singular = holding?.form === 'option' ? 'contract' : 'share';

  if (!holding) {
    return {
      question: `${pending.name} ${splitWords} on ${onDay}. Adjust your typed holding to match?`,
      confirmLabel: 'Apply split',
      beforeShares: '',
      afterShares: '',
    };
  }

  const beforeAbs = Math.abs(holding.qty);
  const afterAbs = beforeAbs * pending.ratio;
  const beforeShares = formatQty(beforeAbs);
  const afterShares = formatQty(afterAbs);
  const unitWord = beforeAbs === 1 ? singular : unit;

  return {
    question: `${pending.name} ${splitWords} on ${onDay}. You typed ${beforeShares} ${unitWord} before that. Change to ${afterShares}?`,
    confirmLabel: `Change to ${afterShares}`,
    beforeShares,
    afterShares,
  };
}
