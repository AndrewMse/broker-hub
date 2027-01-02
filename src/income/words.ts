import type { OptionEvent, ShareEvent } from './events.ts';

/** One history line in plain words. Money and dates are formatted by the screen. Pure. */
export function optionWords(e: OptionEvent, agreed: string | null, expiry: string | null): string {
  const count = Math.abs(e.qty);
  const right = e.option?.kind ?? 'option';
  const plural = count === 1 ? '' : 's';
  const what = `${count} ${right}${plural}${agreed ? ` at ${agreed}` : ''}`;
  const until = expiry ? `, expiring ${expiry}` : '';
  // Closing with a purchase means it had been sold
  const wasSold = e.qty > 0;
  switch (e.what) {
    case 'sold':
      return `Sold ${what}${until}${e.roll ? ', in place of the one bought back' : ''}`;
    case 'bought':
      return `Bought ${what}${until}`;
    case 'boughtBack':
      return `Bought back ${what}${e.roll ? ' and sold another the same day' : ''}`;
    case 'soldBack':
      return `Sold ${what} you had bought`;
    case 'expired':
      return `${what} expired unused`;
    case 'assigned':
      return `${what} assigned`;
    case 'exercised':
      return wasSold ? `${what} was used by its buyer` : `You used ${what}`;
    case 'ended':
      return `${what} ended at expiry`;
    default:
      return `Traded ${what}; the broker doesn’t give its result`;
  }
}

export function shareWords(t: ShareEvent, each: string): string {
  const count = Math.abs(t.qty);
  const line = `${t.qty > 0 ? 'Bought' : 'Sold'} ${count} share${count === 1 ? '' : 's'} at ${each}`;
  if (t.how === 'assigned') return `${line} because an option was assigned`;
  if (t.how === 'exercised') return `${line} because an option was used`;
  return line;
}
