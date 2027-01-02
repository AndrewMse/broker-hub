/**
 * The steps of a roll: buy back a sold option, then sell a new one, confirmed once. It can stop
 * between the two, and then the sale is tried again or left. The engine's record decides the step.
 */
import type { Outcome, Practice, RollResult } from '../../practice/engine.ts';
import { keyOf } from '../../practice/instruments.ts';
import type { Preview } from '../../practice/rules.ts';
import type { Instrument, OrderInput, PracticeOrder, PracticeState, Problem, Roll } from '../../practice/types.ts';
import { rollStep } from '../../practice/view.ts';
import { createIds } from './ids.ts';
import { closingResult, timeOf, type Moved, type PriceTime } from './order-flow.ts';
import { createStore, settleMs } from './store.ts';

export type OptionInstrument = Extract<Instrument, { kind: 'option' }>;

export interface RollDraft {
  /** The option to buy back; null once it has been */
  old: OptionInstrument | null;
  next: OptionInstrument;
  qty: number;
  reason: string;
}

export interface RollReview {
  draft: RollDraft;
  buy: Preview | null;
  sell: Preview;
  /** What buying back makes, after its fee */
  result: number | null;
  at: string | null;
  /** The share of the sale or the buy back whose price moved */
  moved: (Moved & { of: 'buy' | 'sell' }) | null;
}

export type RollFlowStep =
  | { step: 'edit' }
  | { step: 'checking' }
  | { step: 'review'; review: RollReview }
  | { step: 'sending'; review: RollReview }
  /** Nothing new happened: nothing was bought back or sold by this confirmation */
  | { step: 'stopped'; problem: Problem; half: boolean }
  /** Saved, but the buy back never ran */
  | { step: 'pending'; review: RollReview }
  | { step: 'unknown'; review: RollReview | null }
  /** Only the buy back went through */
  | { step: 'half'; sale: OptionInstrument; qty: number; problem: Problem | null; moved: Moved | null }
  | { step: 'done'; sell: PracticeOrder }
  | { step: 'left' }
  /** Carrying on a roll whose buy back never ran; `old` is what it was meant to buy back */
  | { step: 'notStarted'; old: OptionInstrument | null }
  /** There is no such roll */
  | { step: 'gone' };

export interface RollDeps {
  engine: Pick<Practice, 'preview' | 'state' | 'startRoll' | 'resumeRoll' | 'leaveRoll'>;
  priceTime(symbol: string): Promise<PriceTime | null>;
  newId(): string;
  now(): number;
}

const order = (instrument: OptionInstrument, side: 'buy' | 'sell', qty: number, reason: string, id: string, seenPrice: number | null): OrderInput => ({
  id,
  instrument,
  side,
  qty,
  limit: null,
  closeOnly: side === 'buy',
  seenPrice,
  reason,
});

const print = (d: RollDraft) => [d.old ? keyOf(d.old) : '', keyOf(d.next), d.qty].join('|');
const couldNot: Problem = { code: 'noPrices', message: 'The roll couldn’t be checked. Nothing was placed; try again.' };
const nothingDone: Problem = { code: 'noPrices', message: 'Something went wrong and nothing was bought back. Try again.' };
const asOption = (i: Instrument | undefined) => (i?.kind === 'option' ? i : null);

/** `carryOn` is the id of an unfinished roll; without it a new one is started. */
export function createRollFlow(deps: RollDeps, carryOn?: string) {
  const store = createStore<RollFlowStep>(carryOn ? { step: 'checking' } : { step: 'edit' });
  const ids = createIds(deps.newId);
  const saleIds = createIds(deps.newId);
  let latest = 0;
  let shownAt = 0;
  let working = false;
  /** The saved roll once only the buy back has gone through */
  let halfId: string | null = null;
  let halfStep: Extract<RollFlowStep, { step: 'half' }> | null = null;
  let rollId = carryOn ?? '';

  function showHalf(state: PracticeState, roll: Roll, problem: Problem | null, moved: Moved | null = null) {
    const sale = asOption(roll.sell.instrument)!;
    const last = state.orders.find((o) => o.id === roll.sell.id);
    halfId = roll.id;
    // The same sale keeps its id while the engine has no answer under it
    if (!last || last.status === 'pending') saleIds.keep(print({ old: null, next: sale, qty: roll.sell.qty, reason: '' }), roll.sell.id);
    else saleIds.forget();
    halfStep = { step: 'half', sale, qty: roll.sell.qty, problem: problem ?? last?.problem ?? null, moved };
    store.set(halfStep);
  }

  /** Where the engine says this roll stands. False when it has no such roll. */
  function place(state: PracticeState, problem: Problem | null = null, moved: Moved | null = null) {
    const roll = state.rolls.find((r) => r.id === rollId);
    if (!roll) return false;
    const step = rollStep(state, roll);
    if (step === 'done') store.set({ step: 'done', sell: state.orders.find((o) => o.id === roll.sell.id)! });
    else if (step === 'left') store.set({ step: 'left' });
    else if (step === 'boughtBack') showHalf(state, roll, problem, moved);
    else store.set({ step: 'notStarted', old: asOption(state.orders.find((o) => o.id === roll.buyId)?.instrument) });
    return true;
  }

  async function load() {
    try {
      const state = await deps.engine.state();
      if (!place(state)) store.set({ step: 'gone' });
    } catch {
      store.set({ step: 'unknown', review: null });
    }
  }

  async function check(draft: RollDraft, moved: { from: number; of: 'buy' | 'sell' } | null = null) {
    const mine = ++latest;
    store.set({ step: 'checking' });
    let next: RollFlowStep;
    try {
      const buyInput = draft.old && order(draft.old, 'buy', draft.qty, draft.reason, '', null);
      const sellInput = order(draft.next, 'sell', draft.qty, draft.reason, '', null);
      const [buy, sell, found, state] = await Promise.all([
        buyInput ? deps.engine.preview(buyInput) : null,
        deps.engine.preview(sellInput, buyInput ?? undefined),
        deps.priceTime(draft.next.symbol).catch(() => null),
        deps.engine.state(),
      ]);
      const now = moved && (moved.of === 'buy' ? buy : sell)?.price;
      next = {
        step: 'review',
        review: {
          draft,
          buy,
          sell,
          result: buy && buyInput ? closingResult(state, buyInput, buy) : null,
          at: timeOf(found, sell.sharePrice),
          moved: moved && typeof now === 'number' ? { from: moved.from, to: now, of: moved.of } : null,
        },
      };
    } catch {
      next = { step: 'stopped', problem: couldNot, half: !draft.old };
    }
    if (mine !== latest) return;
    shownAt = deps.now();
    store.set(next);
  }

  /** The answer didn't arrive: the saved account says what happened. */
  async function ask(review: RollReview) {
    let state: PracticeState;
    try {
      state = await deps.engine.state();
    } catch {
      return store.set({ step: 'unknown', review });
    }
    if (!place(state)) return store.set({ step: 'stopped', problem: nothingDone, half: false });
    if (store.get().step === 'notStarted') store.set({ step: 'pending', review });
  }

  async function start(review: RollReview) {
    const { draft, buy, sell } = review;
    const key = print(draft);
    rollId = ids.for(key);
    store.set({ step: 'sending', review });
    let result: RollResult;
    try {
      result = await deps.engine.startRoll({
        id: rollId,
        buy: order(draft.old!, 'buy', draft.qty, draft.reason, `${rollId}-buy`, buy!.price),
        sell: order(draft.next, 'sell', draft.qty, draft.reason, `${rollId}-sell`, sell.price),
      });
    } catch {
      return ask(review);
    }
    if (result.step === 'notStarted') {
      const failed: Outcome | null = result.sell ?? result.buy;
      const why = failed?.problem ?? nothingDone;
      if (why.code === 'priceMoved') {
        const of = result.sell ? 'sell' : 'buy';
        return check(draft, { from: (of === 'sell' ? sell.price : buy!.price)!, of });
      }
      // A refusal may be saved under these ids, so another try needs new ones
      if (failed?.status === 'refused') ids.forget();
      return store.set({ step: 'stopped', problem: why, half: false });
    }
    const why = result.sell?.problem ?? null;
    const moved = why?.code === 'priceMoved' && result.sell?.price ? { from: sell.price!, to: result.sell.price } : null;
    try {
      if (!place(await deps.engine.state(), why, moved)) store.set({ step: 'unknown', review });
    } catch {
      store.set({ step: 'unknown', review });
    }
  }

  async function sellAgain(review: RollReview) {
    const { draft, sell } = review;
    const key = print(draft);
    store.set({ step: 'sending', review });
    let result: RollResult;
    try {
      result = await deps.engine.resumeRoll(halfId!, order(draft.next, 'sell', draft.qty, draft.reason, saleIds.for(key), sell.price));
    } catch {
      return ask(review);
    }
    const why = result.sell?.problem ?? null;
    if (why?.code === 'priceMoved') return check(draft, { from: sell.price!, of: 'sell' });
    if (result.sell?.status === 'refused') saleIds.forget();
    if (result.step === 'boughtBack') return store.set({ step: 'stopped', problem: why ?? nothingDone, half: true });
    try {
      if (!place(await deps.engine.state())) store.set({ step: 'gone' });
    } catch {
      store.set({ step: 'unknown', review });
    }
  }

  async function alone(action: () => Promise<unknown>) {
    if (working) return;
    working = true;
    try {
      await action();
    } finally {
      working = false;
    }
  }

  if (carryOn) void load();

  return {
    get: store.get,
    subscribe: store.subscribe,

    edit() {
      const at = store.get();
      if (at.step !== 'checking' && at.step !== 'review' && at.step !== 'stopped') return;
      latest++;
      if (halfStep) store.set({ ...halfStep, moved: null });
      else store.set({ step: 'edit' });
    },

    review(draft: RollDraft) {
      const { step } = store.get();
      const open = step === 'edit' || step === 'stopped' || step === 'review' || step === 'half';
      // After the buy back only the sale is left, whatever was asked for before
      return working || !open ? Promise.resolve() : check(halfId ? { ...draft, old: null } : draft);
    },

    confirm: () =>
      alone(async () => {
        const at = store.get();
        if (at.step !== 'review' || at.review.sell.problem || at.review.buy?.problem || deps.now() - shownAt < settleMs) return;
        await (halfId ? sellAgain(at.review) : start(at.review));
      }),

    /** The saved roll whose buy back never ran: carry on under the same ids. */
    sendAgain: () =>
      alone(async () => {
        const at = store.get();
        if (at.step === 'pending') await start(at.review);
      }),

    /** Gives up on an unfinished roll. Also removes one that never started. */
    leave: () =>
      alone(async () => {
        const { step } = store.get();
        if (step !== 'half' && step !== 'notStarted' && step !== 'pending' && !(step === 'stopped' && halfId)) return;
        try {
          await deps.engine.leaveRoll(rollId);
        } catch {
          // The saved account below says whether it was left
        }
        try {
          if (!place(await deps.engine.state())) store.set({ step: 'left' });
        } catch {
          store.set({ step: 'unknown', review: null });
        }
      }),

    checkResult: () =>
      alone(async () => {
        const at = store.get();
        if (at.step !== 'unknown') return;
        if (at.review) await ask(at.review);
        else await load();
      }),
  };
}

export type RollFlow = ReturnType<typeof createRollFlow>;
