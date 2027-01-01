/**
 * The practice account's one entry point. Prices are fetched first; every change is then one
 * transaction that reads the saved account, checks it and writes it back. One queue covers placing
 * and catching up, so nothing is checked against figures another step is changing.
 */
import type { createDatabase, Reader, Tx } from '../lib/database.ts';
import { createQueue } from '../lib/queue.ts';
import type { Close, CloseAnswer } from '../prices/parse.ts';
import type { Prices } from '../prices/types.ts';
import { round4 } from './book.ts';
import { checkState } from './check.ts';
import { instrumentName, keyOf, today, validInstrument } from './instruments.ts';
import { closeKey, dataFor, fromFuture, noMarket, priceOf, sharePrice, stockData, type Market } from './market.ts';
import { historyCsv, trades, type Trade } from './replay.ts';
import {
  awaitingClose,
  checkWaiting,
  evaluate,
  isExpired,
  priceProblem,
  problem,
  retryCodes,
  shapeProblem,
  unsettled,
  valuesOf,
  type Preview,
} from './rules.ts';
import {
  book,
  cancelExpired,
  cancelOrder,
  byHandFor,
  emptyState,
  fillOrder,
  isLive,
  nextToSettle,
  notice,
  settle,
  startingCashRange,
  stoppedStock,
  syncSplits,
  termsFor,
  tidy,
} from './state.ts';
import type { ByHand, Instrument, Limits, OrderInput, PracticeOrder, PracticeState, Problem, RollStep } from './types.ts';
import { closable, rollStep, viewOf, type PracticeView } from './view.ts';

export interface Outcome {
  /** `notPlaced`: nothing was saved; the same id can be sent again */
  status: 'filled' | 'waiting' | 'refused' | 'cancelled' | 'notPlaced';
  /** Why it isn't filled or waiting; null when the owner cancelled it */
  problem: Problem | null;
  order: PracticeOrder | null;
  /** The price per share now, when `problem.code` is 'priceMoved' */
  price: number | null;
}

export interface RollInput {
  /** Made when the roll is confirmed; sending it again carries on, it never starts a second roll */
  id: string;
  /** The buy back: always now, and only closing */
  buy: OrderInput;
  /** The sale of the new option */
  sell: OrderInput;
}

export interface RollResult {
  step: RollStep;
  /** Null when that order wasn't tried */
  buy: Outcome | null;
  sell: Outcome | null;
}

export type Done = { ok: true } | { ok: false; problem: Problem };

export interface Deps {
  db: ReturnType<typeof createDatabase>;
  prices: Pick<Prices, 'facts' | 'closeOn'>;
  now: () => Date;
}

const schema = {
  name: 'practice',
  migrations: ['CREATE TABLE practice_state (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL)'],
};

const cleanInstrument = (i: Instrument): Instrument =>
  i.kind === 'option'
    ? { kind: 'option', symbol: i.symbol, right: i.right, strike: i.strike, expiry: i.expiry }
    : { kind: 'share', symbol: i.symbol };

const cleanInput = (o: OrderInput): OrderInput => ({
  id: o.id,
  instrument: cleanInstrument(o.instrument),
  side: o.side,
  qty: o.qty,
  limit: o.limit,
  closeOnly: o.closeOnly === true,
  seenPrice: typeof o.seenPrice === 'number' && Number.isFinite(o.seenPrice) ? o.seenPrice : null,
  reason: String(o.reason ?? '').trim().slice(0, 40),
});

const sameOrder = (a: OrderInput, b: OrderInput) =>
  keyOf(a.instrument) === keyOf(b.instrument) && a.side === b.side && a.qty === b.qty && a.limit === b.limit && a.closeOnly === b.closeOnly;

const outcomeOf = (order: PracticeOrder): Outcome => ({
  status: order.status === 'pending' ? 'notPlaced' : order.status,
  problem: order.problem,
  order,
  price: null,
});

const notPlaced = (why: Problem, price: number | null = null): Outcome => ({ status: 'notPlaced', problem: why, order: null, price });
const refusedUnsaved = (why: Problem): Outcome => ({ status: 'refused', problem: why, order: null, price: null });
const changedMeanwhile = () => notPlaced(problem('noPrices', 'The practice account changed meanwhile. Nothing was placed; try again.'));

type Closing = PracticeState['positions'][number] & { price: number };

/** Sells everything of a stock, or buys it back, at these prices, with no fee, and cancels its orders. */
function closeAll(state: PracticeState, symbol: string, source: 'frozen' | 'stopped', closing: Closing[], at: Date) {
  const link = `${source}-${state.nextSeq}`;
  for (const p of closing) {
    const side = p.qty > 0 ? 'sell' : 'buy';
    book(
      state,
      { effectiveOn: today(at), orderId: null, link, source, instrument: p.instrument, side, qty: Math.abs(p.qty), price: p.price, fee: 0 },
      at,
    );
    notice(state, at, 'frozen', symbol, `${instrumentName(p.instrument)} was closed at $${p.price} a share.`);
  }
  for (const o of state.orders) if (isLive(o) && o.instrument.symbol === symbol) cancelOrder(state, o, null, at);
}

export function createPractice({ db, prices, now }: Deps) {
  db.register(schema);
  const inTurn = createQueue();
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());

  /** Ids of the orders and rolls being placed at this moment. Not saved: after a restart nothing is. */
  const running = new Set<string>();

  async function whileRunning<T>(ids: string[], task: () => Promise<T>): Promise<T> {
    const mine = ids.filter((id) => !running.has(id));
    for (const id of mine) running.add(id);
    try {
      return await task();
    } finally {
      for (const id of mine) running.delete(id);
      // The page drew itself without these while they ran: let it look again
      if (mine.length) tell();
    }
  }

  async function readFrom(from: Reader): Promise<PracticeState> {
    const row = await from.getFirstAsync<{ data: string }>('SELECT data FROM practice_state WHERE id = 1', []);
    return row ? (JSON.parse(row.data) as PracticeState) : emptyState();
  }
  const read = () => db.read(readFrom);

  async function write(tx: Tx, value: unknown) {
    if (!checkState(value)) throw new Error('The practice account doesn’t add up, so it wasn’t saved.');
    await tx.runAsync('INSERT OR REPLACE INTO practice_state (id, data) VALUES (1, ?)', [JSON.stringify(value)]);
  }

  /** One transaction: all of the change or none of it. */
  async function change<T>(edit: (state: PracticeState) => T): Promise<T> {
    let changed = false;
    const result = await db.write(async (tx) => {
      const state = await readFrom(tx);
      const before = JSON.stringify(state);
      const out = edit(state);
      tidy(state);
      changed = JSON.stringify(state) !== before;
      if (changed) await write(tx, state);
      // A copy: what is handed out must not change later
      return out;
    });
    if (changed) tell();
    return result;
  }

  /** Everything the next step may need, asked for before any transaction. */
  async function gather(state: PracticeState, extra: Instrument[] = []): Promise<Market> {
    const at = now();
    const symbols = new Set([
      ...state.positions.map((p) => p.instrument.symbol),
      ...state.orders.filter(isLive).map((o) => o.instrument.symbol),
      ...extra.map((i) => i.symbol),
    ]);
    const market = noMarket();
    const expired = state.positions.flatMap((p) =>
      p.instrument.kind === 'option' && isExpired(p.instrument.expiry, at) ? [p.instrument] : [],
    );
    await Promise.all([
      ...[...symbols].map(async (symbol) => {
        const facts = await prices.facts(symbol).catch(() => null);
        market.stocks.set(symbol, facts?.ok ? stockData(facts.value) : facts?.problem === 'notFound' ? 'unknown' : null);
      }),
      ...expired.map(async ({ symbol, expiry }) => {
        const close: CloseAnswer | null = await prices.closeOn(symbol, expiry).catch(() => null);
        // Offline or a busy service is no answer
        if (close && (close.ok || close.problem === 'notYet' || close.problem === 'notFound')) market.answered.add(closeKey(symbol, expiry));
        if (close?.ok) market.closes.set(closeKey(symbol, expiry), close.value);
        else if (close && 'byHand' in close) market.byHand.set(closeKey(symbol, expiry), close.byHand as Close);
      }),
    ]);
    return market;
  }

  /** Keeps the last price seen of each stock, the only one left should it stop being listed. */
  function remember(state: PracticeState, market: Market) {
    const at = now();
    for (const terms of state.stocks) {
      const data = dataFor(market, terms.symbol);
      const price = sharePrice(state, market, terms.symbol, at);
      if (!data || price === null || !Number.isFinite(Date.parse(data.at)) || fromFuture(data, at)) continue;
      if (!terms.last || Date.parse(data.at) >= Date.parse(terms.last.at)) terms.last = { price, at: new Date(data.at).toISOString() };
    }
  }

  function recordTotal(state: PracticeState, market: Market) {
    const at = now();
    remember(state, market);
    if (!state.fills.length || awaitingClose(state, at)) return;
    const worth = valuesOf(state, market, at);
    if (!worth) return;
    const day = today(at);
    const last = state.totals.at(-1);
    if (last && last.day > day) return;
    if (last?.day === day) last.total = worth.total;
    else state.totals.push({ day, total: worth.total });
  }

  /**
   * In this order: waiting orders on expired options are cancelled, expiries settle oldest first,
   * then waiting orders are checked. Returns the stocks a split touched.
   */
  async function settleAndFill(market: Market, placing: string | null): Promise<Set<string>> {
    const split = new Set<string>();
    const at = now();
    await change((state) => cancelExpired(state, at, placing));

    const blocked = new Set<string>();
    for (;;) {
      // Oldest first, read again each time: a split or an assignment changes what is held
      const [next] = (await read()).positions
        .flatMap((p) => (p.instrument.kind === 'option' && isExpired(p.instrument.expiry, at) && !blocked.has(p.instrument.symbol) ? [p.instrument] : []))
        .sort((a, b) => (a.expiry + keyOf(a) < b.expiry + keyOf(b) ? -1 : 1));
      if (!next) break;
      // Splits up to the expiry change the strike before it is compared
      if (await change((state) => syncSplits(state, market, next.symbol, next.expiry, at, placing))) {
        split.add(next.symbol);
        continue;
      }
      if (!(await change((state) => settle(state, market, keyOf(next), at)))) blocked.add(next.symbol);
    }

    for (const { symbol } of (await read()).stocks) {
      if (blocked.has(symbol)) continue;
      await change((state) => {
        if (!unsettled(state, symbol, at) && syncSplits(state, market, symbol, today(at), at, placing)) split.add(symbol);
      });
    }

    for (const { id } of (await read()).orders.filter((o) => o.status === 'waiting')) {
      await change((state) => {
        const order = state.orders.find((o) => o.id === id);
        if (!order || order.status !== 'waiting') return;
        const { symbol } = order.instrument;
        if (unsettled(state, symbol, at) || state.stocks.find((s) => s.symbol === symbol)?.frozen) return;
        const price = priceOf(state, market, order.instrument, at);
        if (price === null || (order.side === 'buy' ? price > order.limit! : price < order.limit!)) return;
        const verdict = checkWaiting(state, market, id, price, at);
        if (verdict === 'fill') fillOrder(state, order, price, at);
        else if (verdict !== 'hold') cancelOrder(state, order, verdict, at);
      });
    }

    await change((state) => recordTotal(state, market));
    return split;
  }

  async function catchUpNow(extra: Instrument[] = []) {
    const state = await read();
    if (!extra.length && !state.positions.length && !state.orders.some((o) => o.status === 'waiting')) {
      await change((s) => {
        cancelExpired(s, now(), null);
        recordTotal(s, noMarket());
      });
      return { state, market: noMarket(), split: new Set<string>() };
    }
    const market = await gather(state, extra);
    const split = await settleAndFill(market, null);
    return { state, market, split };
  }

  /** Runs a saved pending order. */
  async function run(id: string): Promise<Outcome> {
    const state = await read();
    const saved = state.orders.find((o) => o.id === id);
    if (!saved) return changedMeanwhile();
    const market = await gather(state, [saved.instrument]);
    const split = await settleAndFill(market, id);
    const outcome = await change((s): Outcome => {
      const at = now();
      const index = s.orders.findIndex((o) => o.id === id);
      const order = s.orders[index];
      if (!order) return changedMeanwhile();
      if (order.status !== 'pending') return outcomeOf(order);
      const drop = (why: Problem, price: number | null = null) => {
        s.orders.splice(index, 1);
        return notPlaced(why, price);
      };
      const { symbol } = order.instrument;
      if (split.has(symbol) && !s.stocks.find((t) => t.symbol === symbol)?.frozen) {
        return drop(problem('split', `${symbol} has just split. Check the number and the price, then confirm again.`));
      }
      const verdict = evaluate(s, market, order, at, true);
      if (verdict.problem) {
        if (retryCodes.includes(verdict.problem.code)) {
          return drop(verdict.problem, verdict.problem.code === 'priceMoved' ? verdict.price : null);
        }
        order.status = 'refused';
        order.problem = verdict.problem;
        return outcomeOf(order);
      }
      termsFor(s, symbol, at);
      if (order.limit === null) {
        fillOrder(s, order, verdict.fillPrice!, at);
      } else {
        // Already at a good enough price: fill now, at the market's price
        order.status = 'waiting';
        const price = verdict.price!;
        if (order.side === 'buy' ? price <= order.limit : price >= order.limit) fillOrder(s, order, price, at);
      }
      return outcomeOf(order);
    });
    await change((s) => recordTotal(s, market));
    return outcome;
  }

  const placeNow = (input: OrderInput) => whileRunning([input.id], () => placeSaved(input));

  async function placeSaved(input: OrderInput): Promise<Outcome> {
    const wrong = shapeProblem(input);
    if (wrong) {
      const existing = (await read()).orders.find((o) => o.id === input.id);
      return existing && existing.status !== 'pending' ? outcomeOf(existing) : refusedUnsaved(wrong);
    }
    const order = cleanInput(input);
    // Saved with its id before anything runs
    const first = await change((state): Outcome | null => {
      const existing = state.orders.find((o) => o.id === order.id);
      if (existing && existing.status !== 'pending') return outcomeOf(existing);
      if (existing && !sameOrder(existing, order)) {
        return refusedUnsaved(problem('idReused', 'A different order was already confirmed under this number. Start the order again.'));
      }
      const at = now();
      termsFor(state, order.instrument.symbol, at);
      if (existing) Object.assign(existing, { seenPrice: order.seenPrice, reason: order.reason });
      else state.orders.push({ ...order, status: 'pending', at: at.toISOString(), problem: null });
      return null;
    });
    return first ?? run(order.id);
  }

  /** The preview of an order, after an optional buy back. Saves nothing. */
  async function previewNow(input: OrderInput, afterClosing?: OrderInput, confirming = false): Promise<Preview> {
    const order = cleanInput({ ...input, id: input.id || 'preview' });
    const state = await read();
    const instruments = validInstrument(order.instrument) ? [order.instrument] : [];
    const market = await gather(state, instruments);
    const at = now();
    if (afterClosing) {
      const buy = cleanInput({ ...afterClosing, id: afterClosing.id || 'preview-buy', closeOnly: true, limit: null });
      const first = evaluate(state, market, buy, at, false);
      if (first.problem) return first;
      fillOrder(state, { ...buy, status: 'pending', at: at.toISOString(), problem: null }, first.fillPrice!, at);
    }
    return evaluate(state, market, order, at, confirming);
  }

  async function advanceRoll(id: string): Promise<RollResult> {
    const result: RollResult = { step: 'notStarted', buy: null, sell: null };
    const state = await read();
    const roll = state.rolls.find((r) => r.id === id);
    if (!roll) return result;
    if (roll.left) return { ...result, step: rollStep(state, roll) };
    const buy = state.orders.find((o) => o.id === roll.buyId);
    result.buy = buy && buy.status !== 'pending' ? outcomeOf(buy) : null;
    if (!result.buy) return { ...result, step: 'notStarted' };
    if (result.buy.status === 'filled') result.sell = await placeNow(roll.sell);
    const after = await read();
    const saved = after.rolls.find((r) => r.id === id);
    return { ...result, step: saved ? rollStep(after, saved) : 'notStarted' };
  }

  async function startRollNow({ id, buy, sell }: RollInput): Promise<RollResult> {
    const state = await read();
    const existing = state.rolls.find((r) => r.id === id);
    const first = cleanInput({ ...buy, limit: null, closeOnly: true });
    const second = cleanInput({ ...sell, closeOnly: false });
    const nothing: RollResult = { step: 'notStarted', buy: null, sell: null };
    const wrong = shapeProblem(first) ?? shapeProblem(second);
    const a = first.instrument;
    const b = second.instrument;
    if (!existing) {
      if (wrong) return { ...nothing, buy: refusedUnsaved(wrong) };
      if (!id || first.side !== 'buy' || second.side !== 'sell' || a.kind !== 'option' || b.kind !== 'option' || a.symbol !== b.symbol || first.id === second.id) {
        return { ...nothing, buy: refusedUnsaved(problem('badOrder', 'A roll buys back one option and sells another on the same stock.')) };
      }
      const used = state.orders.find((o) => o.id === first.id || o.id === second.id);
      if (used) return { ...nothing, buy: refusedUnsaved(problem('idReused', 'Start the roll again.')) };
      // Both are checked before anything is bought back
      await catchUpNow([a]);
      const halt = (preview: Preview): Outcome | null => {
        const why = preview.problem;
        if (!why) return null;
        return retryCodes.includes(why.code) ? notPlaced(why, preview.price) : refusedUnsaved(why);
      };
      const buyStop = halt(await previewNow(first, undefined, true));
      if (buyStop) return { ...nothing, buy: buyStop };
      const sellStop = halt(await previewNow(second, first, true));
      if (sellStop) return { ...nothing, sell: sellStop };
      // The roll and its buy back are saved together, so a roll always has its order
      await change((s) => {
        const at = now().toISOString();
        termsFor(s, a.symbol, now());
        s.orders.push({ ...first, status: 'pending', at, problem: null });
        s.rolls.push({ id, buyId: first.id, sell: second, left: false, at });
      });
    } else if (existing.left) {
      return { ...nothing, step: rollStep(state, existing) };
    }
    const saved = (await read()).rolls.find((r) => r.id === id)!;
    // Only a buy back that never ran is run again; its outcome is otherwise the first one
    const bought = await placeNow(saved.buyId === first.id ? first : { ...first, id: saved.buyId });
    if (bought.status !== 'filled') {
      await change((s) => {
        s.rolls = s.rolls.filter((r) => r.id !== id);
        for (const o of s.orders) if (o.id === saved.buyId && o.status === 'waiting') cancelOrder(s, o, null, now());
      });
      return { step: 'notStarted', buy: bought, sell: null };
    }
    return advanceRoll(id);
  }

  async function resumeRollNow(id: string, sell: OrderInput): Promise<RollResult> {
    const state = await read();
    const roll = state.rolls.find((r) => r.id === id);
    const nothing: RollResult = { step: 'notStarted', buy: null, sell: null };
    if (!roll) return nothing;
    const step = rollStep(state, roll);
    if (step === 'notStarted' || step === 'left') return { ...nothing, step };
    if (step === 'done') return { ...(await advanceRoll(id)), step };
    const next = cleanInput({ ...sell, closeOnly: false });
    const wrong = shapeProblem(next);
    const old = roll.sell.instrument;
    if (wrong || next.side !== 'sell' || next.instrument.kind !== 'option' || next.instrument.symbol !== old.symbol) {
      return { step, buy: null, sell: refusedUnsaved(wrong ?? problem('badOrder', 'Sell an option on the same stock, or leave the roll.')) };
    }
    const taken = state.orders.find((o) => o.id === next.id);
    // A number already used stands for that order alone
    if (next.id === roll.buyId || (taken && (next.id !== roll.sell.id || !sameOrder(taken, next)))) {
      return { step, buy: null, sell: refusedUnsaved(problem('idReused', 'Start the sale again.')) };
    }
    await change((s) => {
      const saved = s.rolls.find((r) => r.id === id)!;
      for (const o of s.orders) if (o.id === saved.sell.id && o.id !== next.id && o.status === 'pending') cancelOrder(s, o, null, now());
      // An order that has run keeps what it was: the saved sale must go on matching it
      if (!taken || taken.status === 'pending') saved.sell = next;
    });
    return advanceRoll(id);
  }

  return {
    /** Called after every change. Returns how to stop. */
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    /** The order sheet's figures. Nothing is saved. `afterClosing` is a roll's buy back. */
    preview: (input: OrderInput, afterClosing?: OrderInput) => inTurn(() => previewNow(input, afterClosing)),

    place: (input: OrderInput) => inTurn(() => placeNow(input)),

    /** A waiting or unfinished order. Anything else is returned unchanged. */
    cancel: (orderId: string) =>
      inTurn(() =>
        change((state) => {
          const order = state.orders.find((o) => o.id === orderId);
          if (order && isLive(order)) cancelOrder(state, order, null, now());
          return order ?? null;
        }),
      ),

    startRoll: (input: RollInput) => inTurn(() => whileRunning([input.id, input.buy.id], () => startRollNow(input))),

    /** Sells after a buy back that went through. A new `sell.id` is needed once the last one was refused. */
    resumeRoll: (rollId: string, sell: OrderInput) => inTurn(() => whileRunning([rollId], () => resumeRollNow(rollId, sell))),

    leaveRoll: (rollId: string) =>
      inTurn(() =>
        change((state) => {
          const roll = state.rolls.find((r) => r.id === rollId);
          if (!roll) return;
          for (const o of state.orders) {
            if ((o.id === roll.sell.id || o.id === roll.buyId) && o.status === 'pending') cancelOrder(state, o, null, now());
          }
          if (rollStep(state, roll) === 'notStarted') state.rolls = state.rolls.filter((r) => r !== roll);
          else roll.left = true;
        }),
      ),

    /** Settles what has expired, applies splits and checks waiting orders. */
    catchUp: () =>
      inTurn(async () => {
        await catchUpNow();
      }),

    /**
     * The owner's way out when an expiry's own close never arrives: settles it at the last close
     * before, but only at the figures that were shown and confirmed.
     */
    settleByHand: (key: string, shown: ByHand) =>
      inTurn(async (): Promise<Done> => {
        const { market } = await catchUpNow();
        const no = (code: 'noPrices' | 'priceMoved' | 'waitingForExpiry', message: string): Done => ({ ok: false, problem: problem(code, message) });
        const done = await change((state): Done => {
          const at = now();
          const position = state.positions.find((p) => keyOf(p.instrument) === key);
          const i = position?.instrument;
          if (!position || i?.kind !== 'option' || nextToSettle(state, at).get(i.symbol) !== i) {
            return no('waitingForExpiry', 'This option is no longer waiting. Look at what you hold.');
          }
          const found = byHandFor(state, market, i, position.qty, at);
          if (!found) return no('noPrices', 'The last price couldn’t be checked. Nothing was settled; try again.');
          if (
            found.date !== shown.date ||
            found.close !== shown.close ||
            found.assigned !== shown.assigned ||
            found.price !== shown.price ||
            !found.stopped !== !shown.stopped
          ) {
            return no('priceMoved', 'The figures have changed. Nothing was settled; look again and confirm.');
          }
          settle(state, market, key, at, found);
          return { ok: true };
        });
        // What waited for it can move on
        if (done.ok) await catchUpNow();
        return done;
      }),

    /**
     * The way out of a stock that has stopped trading: closes everything of it at the last known
     * price, options at what that price makes them worth, but only as shown and confirmed.
     */
    closeStopped: (symbol: string, shown: { date: string; price: number }) =>
      inTurn(async (): Promise<Done> => {
        const { market } = await catchUpNow();
        return change((state): Done => {
          const at = now();
          const last = stoppedStock(state, market, symbol, at);
          if (!last || !state.positions.some((p) => p.instrument.symbol === symbol)) {
            return { ok: false, problem: problem('noPrices', `${symbol} can’t be closed this way now. Nothing was closed.`) };
          }
          if (last.date !== shown.date || last.price !== shown.price) {
            return { ok: false, problem: problem('priceMoved', 'The figures have changed. Nothing was closed; look again and confirm.') };
          }
          const closing = state.positions
            .filter((p) => p.instrument.symbol === symbol)
            .map((p) => {
              const i = p.instrument;
              const price = i.kind === 'share' ? last.price : round4(Math.max(0, i.right === 'call' ? last.price - i.strike : i.strike - last.price));
              return { ...p, price };
            });
          closeAll(state, symbol, 'stopped', closing, at);
          return { ok: true };
        });
      }),

    /** The way out of a split that couldn't be applied: sells everything of that stock at the latest price. */
    closeFrozen: (symbol: string) =>
      inTurn(async (): Promise<Done> => {
        const { market } = await catchUpNow();
        return change((state): Done => {
          const at = now();
          if (!state.stocks.find((s) => s.symbol === symbol)?.frozen) return { ok: true };
          if (unsettled(state, symbol, at)) {
            return { ok: false, problem: problem('waitingForExpiry', `An ${symbol} option is still waiting for its closing price.`) };
          }
          const held = state.positions.filter((p) => p.instrument.symbol === symbol);
          const data = dataFor(market, symbol);
          const unusable = data && priceProblem(symbol, data, at, 'Nothing was closed');
          if (unusable) return { ok: false, problem: unusable };
          const closing = held.map((p) => ({ ...p, price: priceOf(state, market, p.instrument, at) }));
          if (closing.some((p) => p.price === null)) {
            return { ok: false, problem: problem('noPrices', `The price of ${symbol} couldn’t be reached. Nothing was closed; try again.`) };
          }
          closeAll(state, symbol, 'frozen', closing as Closing[], at);
          return { ok: true };
        });
      }),

    /** The practice page. Reads only; call `catchUp` to move things on. */
    view: async (): Promise<PracticeView> => {
      // Taken on both sides of the read: a placement can start or end while it waits
      const before = [...running];
      const state = await read();
      const busy = new Set([...before, ...running]);
      const market = await gather(state);
      const view = viewOf(state, market, now());
      // Being placed right now is not unfinished
      return {
        ...view,
        unfinished: view.unfinished.filter((o) => !busy.has(o.id)),
        rolls: view.rolls.filter((r) => !busy.has(r.roll.id)),
      };
    },

    /** The saved account, without prices */
    state: read,

    /** How much of this is held, and how much of it no waiting order has spoken for */
    closable: async (instrument: Instrument) => closable(await read(), instrument),

    /** For the journal: from opening a position until nothing is left of it */
    trades: async (): Promise<Trade[]> => trades(await read()),

    historyCsv: async () => historyCsv(await read()),

    /** `key` is `trade:<...>` from `trades()`, or any key of the screen's own for real trades */
    setNote: (key: string, reason: string, note: string) =>
      inTurn(() =>
        change((state) => {
          const next = { key, reason: reason.trim().slice(0, 40), note: note.trim().slice(0, 1000) };
          state.notes = state.notes.filter((n) => n.key !== key);
          if (key && (next.reason || next.note)) state.notes.push(next);
        }),
      ),

    /** False, and nothing saved, when a figure isn't above 0 */
    setLimits: (limits: Partial<Limits>) =>
      inTurn(() =>
        change((state) => {
          const next: Limits = { ...state.limits, ...limits };
          const figures = [next.orderAmount, next.positionQty, next.dailyLoss, next.stockShare, next.invested, next.direction];
          if (!figures.every((n) => Number.isFinite(n) && n > 0) || typeof next.on !== 'boolean') return false;
          state.limits = next;
          return true;
        }),
      ),

    setPaused: (paused: boolean) =>
      inTurn(() =>
        change((state) => {
          state.paused = paused;
        }),
      ),

    dismissNotice: (id: string) =>
      inTurn(() =>
        change((state) => {
          state.notices = state.notices.filter((n) => n.id !== id);
        }),
      ),

    /** Starts the account again. Limits, the pause and notes on real trades stay. False when the amount isn't allowed. */
    reset: (startingCash: number) =>
      inTurn(() =>
        change((state) => {
          if (!(startingCash >= startingCashRange.min && startingCash <= startingCashRange.max)) return false;
          const notes = state.notes.filter((n) => !n.key.startsWith('trade:'));
          Object.assign(state, emptyState(startingCash), { limits: state.limits, paused: state.paused, notes });
          return true;
        }),
      ),

    /** The part of a copy. A copy without it leaves the practice account empty. */
    part: {
      name: 'practice',
      label: 'practice account',
      read: () => read(),
      check: checkState,
      empty: () => emptyState(),
      write,
    },
  };
}

export type Practice = ReturnType<typeof createPractice>;