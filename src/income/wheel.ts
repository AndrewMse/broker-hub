import type { BrokerId } from '../api/types.ts';
import type { OpenSold, OptionBook, OptionEvent, ShareEvent } from './events.ts';
import { afterOptions, allTied, type AfterOptions } from './income.ts';

/** Each stock's story: puts sold, shares bought, calls sold, in the order the trades show. Pure. */

export type WheelStage = 'shares' | 'puts' | 'calls' | 'none';

export type WheelEntry = { id: string; on: string } & ({ type: 'option'; event: OptionEvent } | { type: 'shares'; trade: ShareEvent });

export interface WheelStock {
  key: string;
  broker: BrokerId;
  name: string;
  currency: string;
  stage: WheelStage;
  after: AfterOptions | null;
  open: OpenSold[];
  /** Newest first */
  entries: WheelEntry[];
}

export interface RealWheels extends Pick<OptionBook, 'from' | 'notes'> {
  kind: 'real';
  stocks: WheelStock[];
}

const order: WheelStage[] = ['shares', 'puts', 'calls', 'none'];

export function wheelsOf(book: OptionBook): RealWheels {
  const stocks = book.stocks
    .filter((s) => s.options.length || s.open.length)
    .map((s): WheelStock => {
      const stage: WheelStage = s.shares ? 'shares' : s.open.some((o) => o.right === 'put') ? 'puts' : s.open.length ? 'calls' : 'none';
      const entries: WheelEntry[] = [
        ...s.options.map((event) => ({ id: event.id, on: event.on, type: 'option' as const, event })),
        ...s.stockTrades.map((trade) => ({ id: trade.id, on: trade.on, type: 'shares' as const, trade })),
      ].sort((a, b) => b.on.localeCompare(a.on) || b.id.localeCompare(a.id));
      return { key: s.key, broker: s.broker, name: s.name, currency: s.currency, stage, after: afterOptions(s, allTied(book, s.broker)), open: s.open, entries };
    })
    .sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage) || a.name.localeCompare(b.name));
  return { kind: 'real', from: book.from, notes: book.notes, stocks };
}
