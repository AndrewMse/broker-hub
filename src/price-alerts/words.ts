import { price, shortDate } from '../lib/format.ts';
import type { PriceAlert } from './model.ts';

export const lineText = (alert: PriceAlert) => `${alert.direction === 'above' ? 'At or above' : 'At or below'} ${price(alert.price, alert.currency)}`;

/** A price far past the line may be a split Yahoo hasn't listed yet. A real fall is still told at once. */
export const splitHint = ({ status, price: line }: PriceAlert) =>
  status.is === 'reached' && Math.abs(Math.log(status.price / line)) > 0.25 ? ' That’s a big move: check that the shares weren’t split.' : '';

export function statusText(alert: PriceAlert) {
  const { status, currency, code } = alert;
  switch (status.is) {
    case 'on': return null;
    case 'reached': {
      const when = new Date(status.priceAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      return `Reached: ${price(status.price, currency)} on ${when}.${splitHint(alert)} Turn it on again to be told next time.`;
    }
    case 'split': return `Cancelled: ${code} split its shares on ${shortDate(status.on, true)}, so the old price no longer compares. Edit it to set a new price.`;
    case 'expired': return 'Stopped: the option it was made for has expired.';
    case 'tooOld': return 'Stopped: it couldn’t be checked for almost a year, and a split could have been missed. Edit it to set a new price.';
  }
}
