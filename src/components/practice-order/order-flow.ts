/**
 * The steps of one practice order: edit, review, confirm, result. No React, so `node --test` runs it
 * against the real engine. Nothing is ever shown as placed unless the engine says so.
 */
import type { Outcome, Practice } from '../../practice/engine.ts';
import { keyOf, multiplierOf } from '../../practice/instruments.ts';
import type { Preview } from '../../practice/rules.ts';
import type { OrderInput, PracticeState, Problem } from '../../practice/types.ts';
import { createIds } from './ids.ts';
import { createStore, settleMs } from './store.ts';

export type Draft = Pick<OrderInput, 'instrument' | 'side' | 'qty' | 'limit' | 'closeOnly' | 'reason'>;

export interface PriceTime {
  price: number;
  at: string;
}

export interface Moved {
  from: number;
  to: number;
}

export interface Reviewed {
  draft: Draft;
  preview: Preview;
  /** When the share price is from; null when not known */
  at: string | null;
  /** What closing makes, after this order's fee; null when nothing is closed */
  result: number | null;
  moved: Moved | null;
}

export type OrderStep =
  | { step: 'edit' }
  | { step: 'checking' }
  | { step: 'review'; review: Reviewed }
  | { step: 'sending'; review: Reviewed }
  /** Nothing was placed and nothing is saved; the same order can be checked again */
  | { step: 'stopped'; draft: Draft; problem: Problem }
  /** Saved, but it never ran */
  | { step: 'pending'; review: Reviewed }
  /** The engine couldn't even be asked */
  | { step: 'unknown'; review: Reviewed }
  | { step: 'done'; review: Reviewed; outcome: Outcome };

export interface OrderDeps {
  engine: Pick<Practice, 'preview' | 'place' | 'state' | 'cancel'>;
  priceTime(symbol: string): Promise<PriceTime | null>;
  newId(): string;
  now(): number;
}

const print = (d: Draft) => [keyOf(d.instrument), d.side, d.qty, d.limit, d.closeOnly].join('|');

const couldNot: Problem = { code: 'noPrices', message: 'The order couldn’t be checked. Nothing was placed; try again.' };
const nothingSaved: Problem = { code: 'noPrices', message: 'Something went wrong and nothing was placed. Try again.' };

/** What closing part of a position makes at this price, after the fee. */
export function closingResult(state: PracticeState, draft: Draft, preview: Preview): number | null {
  const position = state.positions.find((p) => keyOf(p.instrument) === keyOf(draft.instrument));
  if (!position || preview.fillPrice === null) return null;
  if (draft.side === 'buy' ? position.qty >= 0 : position.qty <= 0) return null;
  const qty = Math.min(draft.qty, Math.abs(position.qty));
  const each = position.qty > 0 ? preview.fillPrice - position.average : position.average - preview.fillPrice;
  return each * qty * multiplierOf(draft.instrument) - preview.fee;
}

/** The time belongs to the price only when both are the same price. */
export const timeOf = (found: PriceTime | null, price: number | null) =>
  found && price !== null && Math.abs(found.price - price) < 1e-4 ? found.at : null;

export function createOrderFlow(deps: OrderDeps) {
  const store = createStore<OrderStep>({ step: 'edit' });
  const ids = createIds(deps.newId);
  /** Only the latest check may show its answer */
  let latest = 0;
  let shownAt = 0;
  let working = false;
  let sent: OrderInput | null = null;

  async function check(draft: Draft, moved: { from: number } | null = null) {
    const mine = ++latest;
    store.set({ step: 'checking' });
    let next: OrderStep;
    try {
      const [preview, found, state] = await Promise.all([
        deps.engine.preview({ ...draft, id: '', seenPrice: null }),
        deps.priceTime(draft.instrument.symbol).catch(() => null),
        deps.engine.state(),
      ]);
      next = {
        step: 'review',
        review: {
          draft,
          preview,
          at: timeOf(found, preview.sharePrice),
          result: closingResult(state, draft, preview),
          moved: moved && preview.price !== null ? { from: moved.from, to: preview.price } : null,
        },
      };
    } catch {
      next = { step: 'stopped', draft, problem: couldNot };
    }
    if (mine !== latest) return;
    shownAt = deps.now();
    store.set(next);
  }

  /** The engine's own record of this id, when its answer didn't arrive. */
  async function ask(review: Reviewed, id: string) {
    let state: PracticeState;
    try {
      state = await deps.engine.state();
    } catch {
      return store.set({ step: 'unknown', review });
    }
    const order = state.orders.find((o) => o.id === id);
    if (!order) return store.set({ step: 'stopped', draft: review.draft, problem: nothingSaved });
    if (order.status === 'pending') return store.set({ step: 'pending', review });
    ids.forget();
    store.set({ step: 'done', review, outcome: { status: order.status, problem: order.problem, order, price: null } });
  }

  async function send(review: Reviewed) {
    const input: OrderInput = { ...review.draft, id: ids.for(print(review.draft)), seenPrice: review.preview.price };
    sent = input;
    store.set({ step: 'sending', review });
    let outcome: Outcome;
    try {
      outcome = await deps.engine.place(input);
    } catch {
      return ask(review, input.id);
    }
    if (outcome.status === 'notPlaced') {
      const why = outcome.problem;
      if (why?.code === 'priceMoved') return check(review.draft, { from: input.seenPrice! });
      // The engine's word that nothing ran; it may still hold the order unrun
      if (!why) return ask(review, input.id);
      return store.set({ step: 'stopped', draft: review.draft, problem: why });
    }
    ids.forget();
    store.set({ step: 'done', review, outcome });
  }

  /** One action at a time, so a second tap does nothing. */
  async function alone(action: () => Promise<unknown>) {
    if (working) return;
    working = true;
    try {
      await action();
    } finally {
      working = false;
    }
  }

  return {
    get: store.get,
    subscribe: store.subscribe,

    /** A field changed, or "Change the order": whatever was reviewed no longer counts. */
    edit() {
      const { step } = store.get();
      if (step !== 'checking' && step !== 'review' && step !== 'stopped') return;
      latest++;
      store.set({ step: 'edit' });
    },

    review(draft: Draft) {
      const { step } = store.get();
      if (working || (step !== 'edit' && step !== 'stopped' && step !== 'review')) return Promise.resolve();
      return check(draft);
    },

    confirm: () =>
      alone(async () => {
        const at = store.get();
        if (at.step !== 'review' || at.review.preview.problem || deps.now() - shownAt < settleMs) return;
        await send(at.review);
      }),

    /** An order that was saved but never ran: send it again under the same id. */
    sendAgain: () =>
      alone(async () => {
        const at = store.get();
        if (at.step === 'pending') await send(at.review);
      }),

    /** Removes the unrun order, then returns to the form. */
    discard: () =>
      alone(async () => {
        const at = store.get();
        if (at.step !== 'pending' || !sent) return;
        try {
          const order = await deps.engine.cancel(sent.id);
          if (order && order.status !== 'cancelled') return await ask(at.review, sent.id);
        } catch {
          return await ask(at.review, sent.id);
        }
        ids.forget();
        store.set({ step: 'edit' });
      }),

    checkResult: () =>
      alone(async () => {
        const at = store.get();
        if (at.step === 'unknown' && sent) await ask(at.review, sent.id);
      }),
  };
}

export type OrderFlow = ReturnType<typeof createOrderFlow>;
