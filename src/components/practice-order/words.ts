/** The sentences of the order sheet and the roll. Pure. */
import type { Outcome } from '../../practice/engine.ts';
import { amountText, dayName, instrumentName, moneyText, multiplierOf } from '../../practice/instruments.ts';
import type { Preview } from '../../practice/rules.ts';
import type { Instrument, PracticeOrder, Problem, Side } from '../../practice/types.ts';

/** Per share: up to four decimals under 10 dollars */
export const priceText = (n: number) => (Math.abs(n) < 10 ? `$${Number(n.toFixed(4)).toFixed(Math.max(2, (String(Number(n.toFixed(4))).split('.')[1] ?? '').length))}` : moneyText(n));

const unit = (i: Instrument, qty: number) => `${i.kind === 'share' ? 'share' : 'contract'}${qty === 1 ? '' : 's'}`;

/** "Sell 2 contracts of AAPL $250 put, 29 Jan 2027" */
export function orderTitle(instrument: Instrument, side: Side, qty: number, closing: boolean) {
  const verb = side === 'sell' ? 'Sell' : closing && instrument.kind === 'option' ? 'Buy back' : 'Buy';
  return `${verb} ${amountText(qty)} ${unit(instrument, qty)} of ${instrumentName(instrument)}`;
}

/** What the sheet is about: closing a sold position is buying it back. */
export const closeTitle = (held: number) => (held < 0 ? 'Buy back' : 'Close');

export function totalLabel(side: Side, limit: number | null) {
  if (limit === null) return side === 'buy' ? 'You pay about' : 'You get about';
  return side === 'buy' ? 'You pay at most' : 'You get at least';
}

/** What expiry would do to what this order opens. Empty when it only closes. */
export function atExpiry(i: Instrument, side: Side, preview: Pick<Preview, 'openingQty' | 'shrinks'>, qty: number): string {
  if (i.kind !== 'option') return '';
  const day = dayName(i.expiry);
  const past = i.right === 'put' ? 'below' : 'above';
  const strike = priceText(i.strike);
  if (side === 'sell') {
    const n = preview.openingQty;
    if (!(n > 0)) return '';
    const shares = n * multiplierOf(i);
    const then =
      i.right === 'put'
        ? `you buy ${amountText(shares)} ${i.symbol} shares at ${strike} each, ${moneyText(shares * i.strike)} in all`
        : `${amountText(shares)} of your ${i.symbol} shares are sold at ${strike} each`;
    return `If ${i.symbol} closes ${past} ${strike} on ${day}, ${then}. Otherwise the option ends and you keep what you were paid.`;
  }
  if (preview.shrinks) return '';
  return `If ${i.symbol} closes ${past} ${strike} on ${day}, you are paid the difference for each share, ${amountText(qty * multiplierOf(i))} shares in all. Otherwise the option ends worth nothing and you lose what you paid.`;
}

/** "Makes $120.00" or "Loses $20.00" */
export const madeText = (n: number) => (n < -0.005 ? `Loses ${moneyText(-n)}` : n > 0.005 ? `Makes ${moneyText(n)}` : 'Breaks even');

export const differenceText = (n: number) =>
  n < -0.005 ? `It costs you ${moneyText(-n)} more than you get` : n > 0.005 ? `You get ${moneyText(n)} more than it costs` : 'It costs what you get';

const fillPrice = (order: PracticeOrder | null) => (order?.limit == null ? '' : priceText(order.limit));

export function resultWords(outcome: Pick<Outcome, 'status' | 'problem' | 'order'>) {
  const { status, problem, order } = outcome;
  const what = order ? orderTitle(order.instrument, order.side, order.qty, order.closeOnly) : '';
  if (status === 'filled') return { title: 'Done', text: `${what}: filled with practice money.` };
  if (status === 'waiting') {
    return {
      title: 'Waiting for your price',
      text: `${what} waits until the price is ${fillPrice(order)} a share or ${order?.side === 'buy' ? 'less' : 'more'}. It is checked while the app is open.`,
    };
  }
  if (status === 'refused') return { title: 'Refused', text: problem?.message ?? 'The order was refused. Nothing was traded.' };
  if (status === 'cancelled') return { title: 'Cancelled', text: problem?.message ?? 'This order was cancelled. Nothing was traded.' };
  return { title: 'Not placed', text: problem?.message ?? 'Nothing was placed.' };
}

/** What to do about a problem, beside the engine's own sentence. */
export function wayForward(problem: Problem): string {
  switch (problem.code) {
    case 'noPrices':
      return 'Check your connection, then try again.';
    case 'noEstimate':
      return 'Choose another stock.';
    case 'expired':
      return 'Choose a later expiry.';
    case 'waitingForExpiry':
      return 'The app looks for the closing price again when you try again.';
    case 'split':
      return 'A split changes the number of shares and the price of each. Look at both before you confirm.';
    case 'frozen':
      return 'You can close everything you have of this stock at its latest price.';
    default:
      return '';
  }
}
