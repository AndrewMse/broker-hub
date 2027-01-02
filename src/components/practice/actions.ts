/** What the page's own buttons change. Nothing here runs by itself: each needs a tap. */
import { useRef, useState } from 'react';
import { dataDate } from '@/lib/format';
import { instrumentName, practice, type PositionView, type PracticeOrder, type Preview } from '@/practice';
import { asInput, closeFrozenText, closeStoppedText, orderHref, orderTitle, settleText, type FrozenStock, type StoppedStock } from './present';
import { go } from './ui';
import { dollars, priceText } from './words';

export interface Dialog {
  title: string;
  message: string;
  choices: { label: string; onPress: () => void; tone?: 'primary' | 'danger' | 'secondary' }[];
  cancelLabel: string;
}

const done = (title: string, message: string, choices: Dialog['choices'] = []): Dialog => ({ title, message, choices, cancelLabel: 'Done' });
const failed = done('That didn’t work', 'The practice account couldn’t be read or saved. Check the page before you try again.');

export function useActions() {
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  /** One change at a time; a second tap does nothing. */
  async function run(task: () => Promise<Dialog | null>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      setDialog(await task());
    } catch {
      setDialog(failed);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const cancel = (order: PracticeOrder) =>
    run(async () => {
      const after = await practice.cancel(order.id);
      return after && after.status !== 'cancelled'
        ? done('It had already gone through', `${orderTitle(order, instrumentName(order.instrument))} was not cancelled. Check what you hold.`)
        : null;
    });

  const send = (order: PracticeOrder, preview: Preview) =>
    run(async () => {
      const outcome = await practice.place({ ...asInput(order), seenPrice: preview.price });
      if (outcome.status === 'filled') return done('Done', 'The order was filled with practice money.');
      if (outcome.status === 'waiting') return done('Waiting for your price', 'The order is now in the list of waiting orders. It is checked while the app is open.');
      const why = outcome.problem?.message ?? 'Nothing was traded.';
      if (outcome.status === 'refused') return done('Refused', why);
      if (outcome.status === 'cancelled') return done('Cancelled', why);
      return done('Not placed', `${why} It is no longer in the list; set it up again if you still want it.`, [
        { label: 'Set it up again', onPress: () => { setDialog(null); go(orderHref(order.instrument, { side: order.side, close: order.closeOnly })); } },
      ]);
    });

  /** Shows the price now and asks again; only the answer to that sends the order, under its first id. */
  const retry = (order: PracticeOrder) =>
    run(async () => {
      const preview = await practice.preview(asInput(order));
      const title = orderTitle(order, instrumentName(order.instrument));
      if (preview.problem) return done('It can’t go through now', `${title}. ${preview.problem.message} Nothing was changed.`);
      const terms =
        order.limit === null
          ? `The price is now ${priceText(preview.price)} a share${order.instrument.kind === 'option' ? ' (estimate)' : ''}. About ${dollars(preview.amount)} plus the ${dollars(preview.fee)} fee.`
          : `It waits for ${priceText(order.limit)} a share or better. The price is now ${priceText(preview.price)}. The fee is ${dollars(preview.fee)}.`;
      return {
        title: 'Place this practice order?',
        message: `${title}. ${terms}`,
        choices: [{ label: 'Place practice order', onPress: () => void send(order, preview) }],
        cancelLabel: 'Not now',
      };
    });

  const askCloseFrozen = (stock: FrozenStock) =>
    setDialog({
      title: `Close ${stock.symbol} at the last price?`,
      message: closeFrozenText(stock),
      cancelLabel: 'Not now',
      choices: [
        {
          label: 'Close at the last price',
          tone: 'danger',
          onPress: () =>
            void run(async () => {
              const result = await practice.closeFrozen(stock.symbol);
              return result.ok ? null : done('Nothing was closed', result.problem.message);
            }),
        },
      ],
    });

  const askCloseStopped = (stock: StoppedStock) =>
    setDialog({
      title: stock.last.worthless ? `Close ${stock.symbol} at nothing?` : `Close ${stock.symbol} at its last known price?`,
      message: closeStoppedText(stock, dataDate(stock.last.date)),
      cancelLabel: 'Not now',
      choices: [
        {
          label: 'Close it by hand',
          tone: 'danger',
          onPress: () =>
            void run(async () => {
              const result = await practice.closeStopped(stock.symbol, stock.last);
              return result.ok ? null : done('Nothing was closed', result.problem.message);
            }),
        },
      ],
    });

  const askSettle = (position: PositionView) => {
    const shown = position.byHand;
    if (!shown) return;
    setDialog({
      title: 'Settle this option by hand?',
      message: settleText(position, dataDate(shown.date)),
      cancelLabel: 'Not now',
      choices: [
        {
          label: 'Settle it',
          tone: 'danger',
          onPress: () =>
            void run(async () => {
              const result = await practice.settleByHand(position.key, shown);
              return result.ok ? null : done('Nothing was settled', result.problem.message);
            }),
        },
      ],
    });
  };

  const dismiss = (id: string) =>
    run(async () => {
      await practice.dismissNotice(id);
      return null;
    });

  return { dialog, busy, close: () => setDialog(null), cancel, retry, askCloseFrozen, askCloseStopped, askSettle, dismiss };
}

export type Actions = ReturnType<typeof useActions>;
