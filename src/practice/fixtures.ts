/** For tests only: invented prices, a clock that can be moved and a real SQLite in memory. */
import assert from 'node:assert/strict';
import { memoryDatabase } from '../book/memory-db.ts';
import { isTradingDay, previousTradingDay } from '../logic/market-calendar.ts';
import type { createDatabase } from '../lib/database.ts';
import type { StockFacts } from '../prices/types.ts';
import { createPractice, type Deps, type Outcome } from './engine.ts';
import { checkState } from './check.ts';
import type { Instrument, OrderInput, Right } from './types.ts';

export interface FakeStock {
  price: number;
  volatility: number | null;
  splits: { date: string; ratio: number }[];
  currency: string;
  type: 'stock' | 'etf' | 'other';
  /** When the price is from; the desk's own time unless set */
  at?: string;
}

export function fakePrices() {
  const stocks = new Map<string, FakeStock>();
  const closes = new Map<string, { date: string; close: number }>();
  const world = {
    stocks,
    closes,
    down: false,
    clock: () => new Date(),
    stock(symbol: string, price: number, more: Partial<FakeStock> = {}) {
      const defaults: Omit<FakeStock, 'price'> = { volatility: 0.3, splits: [], currency: 'USD', type: 'stock' };
      stocks.set(symbol, { ...defaults, ...stocks.get(symbol), ...more, price });
    },
    close(symbol: string, date: string, close: number, on = isTradingDay(date) ? date : previousTradingDay(date)) {
      closes.set(`${symbol} ${date}`, { date: on, close });
    },
    prices: null as unknown as Deps['prices'],
  };
  world.prices = {
      async facts(symbol: string) {
        if (world.down) return { ok: false, problem: 'offline' } as const;
        const s = stocks.get(symbol);
        if (!s) return { ok: false, problem: 'notFound' } as const;
        const value = {
          listing: { code: symbol, name: symbol, exchange: 'Invented', timezone: 'America/New_York', currency: s.currency, type: s.type },
          price: s.price,
          at: s.at ?? world.clock().toISOString(),
          volatility1y: s.volatility,
          splits: s.splits,
        } as StockFacts;
        return { ok: true, value } as const;
      },
      async closeOn(symbol: string, date: string) {
        const found = closes.get(`${symbol} ${date}`);
        return !world.down && found ? ({ ok: true, value: found } as const) : ({ ok: false, problem: world.down ? 'offline' : 'notYet' } as const);
      },
  };
  return world;
}

export const share = (symbol: string): Instrument => ({ kind: 'share', symbol });
export const option = (symbol: string, right: Right, strike: number, expiry: string) => ({ kind: 'option' as const, symbol, right, strike, expiry });
export const put = (strike: number, expiry = '2026-03-20', symbol = 'AAPL') => option(symbol, 'put', strike, expiry);
export const call = (strike: number, expiry = '2026-03-20', symbol = 'AAPL') => option(symbol, 'call', strike, expiry);

export function desk(start = '2026-03-02T15:00:00Z', db: ReturnType<typeof createDatabase> = memoryDatabase().db) {
  const world = fakePrices();
  world.stock('AAPL', 200);
  let clock = new Date(start);
  world.clock = () => clock;
  const deps: Deps = { db, prices: world.prices, now: () => new Date(clock) };
  let next = 1;

  const order = (instrument: Instrument, side: 'buy' | 'sell', qty: number, more: Partial<OrderInput> = {}): OrderInput => ({
    id: `o${next++}`,
    instrument,
    side,
    qty,
    limit: null,
    closeOnly: false,
    seenPrice: null,
    reason: '',
    ...more,
  });

  const self = {
    world,
    db,
    deps,
    practice: createPractice(deps),
    order,
    at(moment: string) {
      clock = new Date(moment);
    },
    now: () => new Date(clock),
    /** As after the app was killed: nothing is kept but the database */
    restart() {
      self.practice = createPractice(deps);
      return self.practice;
    },
    /** What the screen would send: confirmed at the price now on screen */
    async confirm(input: OrderInput) {
      if (input.limit !== null || input.seenPrice !== null) return input;
      const preview = await self.practice.preview(input);
      return { ...input, seenPrice: preview.price };
    },
    async place(instrument: Instrument, side: 'buy' | 'sell', qty: number, more: Partial<OrderInput> = {}): Promise<Outcome> {
      return self.practice.place(await self.confirm(order(instrument, side, qty, more)));
    },
    async filled(instrument: Instrument, side: 'buy' | 'sell', qty: number, more: Partial<OrderInput> = {}) {
      const outcome = await self.place(instrument, side, qty, more);
      assert.equal(outcome.status, 'filled', outcome.problem?.message);
      return outcome;
    },
    async refused(code: string, instrument: Instrument, side: 'buy' | 'sell', qty: number, more: Partial<OrderInput> = {}) {
      const outcome = await self.place(instrument, side, qty, more);
      assert.equal(outcome.problem?.code, code, `${outcome.status}: ${outcome.problem?.message}`);
      return outcome;
    },
    state: () => self.practice.state(),
    async held(instrument: Instrument) {
      return (await self.practice.closable(instrument)).held;
    },
    /** Cash, as if the account had started with this much */
    async cash(amount: number) {
      assert.ok(await self.practice.reset(amount));
    },
    limitsOff: () => self.practice.setLimits({ on: false }),
    /** Cash plus positions at today's price = starting cash + realized + unrealized - fees */
    async balanced() {
      const state = await self.state();
      assert.ok(checkState(state), 'the saved account adds up');
      const view = await self.practice.view();
      if (view.total === null) return view;
      const left = view.cash + view.positionsValue!;
      const right = view.startingCash + view.realized + view.unrealized! - view.fees;
      assert.ok(Math.abs(left - right) < 1e-5, `${left} is not ${right}`);
      assert.ok(Math.abs(view.total - left) < 1e-6);
      return view;
    },
  };
  return self;
}
