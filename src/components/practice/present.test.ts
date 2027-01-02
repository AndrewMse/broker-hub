import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PracticeOrder, PositionView, RollView } from '../../practice/index.ts';
import {
  canPractise,
  chartSeries,
  closeStoppedText,
  closeFrozenText,
  frozenStocks,
  heldPositions,
  isEmpty,
  looseOrders,
  missingNote,
  orderHref,
  orderTitle,
  reopenedFigures,
  resultFraction,
  rollHref,
  settleText,
  stoppedStocks,
  unpriced,
} from './present.ts';

const put = { kind: 'option', symbol: 'AAPL', right: 'put', strike: 182.5, expiry: '2027-01-15' } as const;
const position = (more: Partial<PositionView>): PositionView => ({
  key: 'AAPL',
  instrument: { kind: 'share', symbol: 'AAPL' },
  name: 'AAPL',
  qty: 10,
  average: 100,
  price: 110,
  value: 1100,
  unrealized: 100,
  sharePrice: 110,
  pastStrike: null,
  daysLeft: null,
  sharesMissing: 0,
  waitingForClose: false,
  frozen: false,
  byHand: null,
  stopped: null,
  reopened: null,
  ...more,
});

test('links carry what the order and roll pages need', () => {
  assert.equal(orderHref(null), '/practice/order');
  assert.equal(orderHref({ kind: 'share', symbol: 'BRK-B' }, { side: 'buy' }), '/practice/order?symbol=BRK-B&side=buy');
  assert.equal(orderHref(put, { close: true }), '/practice/order?symbol=AAPL&right=put&strike=182.5&expiry=2027-01-15&kind=option&close=1');
  assert.equal(rollHref(put), '/practice/roll?symbol=AAPL&right=put&strike=182.5&expiry=2027-01-15');
  assert.equal(rollHref('abc-1'), '/practice/roll?id=abc-1');
});

test('an unknown price is named, never counted as 0', () => {
  const positions = [position({}), position({ name: 'MSFT', price: null, unrealized: null })];
  assert.deepEqual(unpriced({ positions }), ['MSFT']);
  assert.equal(missingNote({ positions }), 'Unknown, because there is no price now for MSFT.');
  assert.equal(missingNote({ positions: [position({})] }), null);
  const waiting = position({ name: 'AAPL put', price: null, waitingForClose: true });
  assert.deepEqual(unpriced({ positions: [waiting] }), []);
  assert.equal(
    missingNote({ positions: [positions[1], waiting] }),
    'Unknown, because there is no price now for MSFT, and the closing price isn’t known yet for AAPL put, which expired.',
  );
  assert.equal(resultFraction({ result: null, startingCash: 100_000 }), null);
  assert.equal(resultFraction({ result: 500, startingCash: 100_000 }), 0.005);
  assert.equal(resultFraction({ result: -1.15, startingCash: 100_000 }), 0);
});

test('a reopened position: both together, and no break-even says why', () => {
  const reopened = { closedAt: '2026-12-01T15:00:00Z', closedResult: -50, bankedResult: -51, breakEven: 105.1 };
  assert.equal(reopenedFigures(position({ reopened }))!.together, 49);
  assert.equal(reopenedFigures(position({ reopened, unrealized: null }))!.together, null);
  assert.equal(reopenedFigures(position({ reopened: { ...reopened, breakEven: null } }))!.noBreakEven, 'You are ahead at any price.');
  assert.equal(reopenedFigures(position({ qty: -1, reopened: { ...reopened, breakEven: null } }))!.noBreakEven, 'No price gets you even.');
  assert.equal(reopenedFigures(position({})), null);
});

test('the chart needs two days', () => {
  assert.equal(chartSeries([{ day: '2026-12-30', total: 100 }]), null);
  const two = chartSeries([{ day: '2026-12-30', total: 100 }, { day: '2026-12-31', total: 90 }])!;
  assert.deepEqual([two.change, two.range, two.series.v], [-10, '1M', [100, 90]]);
  assert.equal(chartSeries([{ day: '2026-01-02', total: 1 }, { day: '2026-12-31', total: 2 }])!.range, '1Y');
});

test('sold options are listed apart, and a roll keeps its own unfinished order', () => {
  const sold = position({ instrument: put, qty: -1 });
  const bought = position({ instrument: put, qty: 1 });
  assert.deepEqual(heldPositions({ positions: [position({}), sold, bought] }).length, 2);
  const order = (id: string) => ({ id }) as PracticeOrder;
  const rolls = [{ roll: { buyId: 'b', sell: { id: 's' } } }] as RollView[];
  assert.deepEqual(looseOrders({ unfinished: [order('a'), order('b'), order('s')], rolls }).map((o) => o.id), ['a']);
});

test('a frozen stock says what closing it does', () => {
  const frozen = frozenStocks({ positions: [position({ frozen: true }), position({ instrument: put, name: 'AAPL put', qty: -2, frozen: true }), position({})] });
  assert.equal(frozen.length, 1);
  const text = closeFrozenText(frozen[0]);
  assert.match(text, /^Sells 10 shares of AAPL\. Buys back 2 contracts of AAPL put\./);
  assert.match(text, /can’t be undone/);
});

test('empty, and what can be practised', () => {
  const nothing = { fills: [], positions: [], waiting: [], unfinished: [], rolls: [] };
  assert.equal(isEmpty(nothing), true);
  assert.equal(isEmpty({ ...nothing, unfinished: [{} as PracticeOrder] }), false);
  const us = { currency: 'USD', timezone: 'America/New_York', type: 'etf' };
  assert.equal(canPractise(us), true);
  assert.equal(canPractise({ ...us, currency: 'EUR' }), false);
  assert.equal(canPractise({ ...us, type: 'crypto' }), false);
  assert.equal(canPractise({ ...us, timezone: null }), false);
});

test('an order reads as on the order page', () => {
  assert.equal(orderTitle({ instrument: put, side: 'buy', qty: 2, closeOnly: true }, 'AAPL put'), 'Buy back 2 contracts of AAPL put');
  assert.equal(orderTitle({ instrument: { kind: 'share', symbol: 'AAPL' }, side: 'sell', qty: 1, closeOnly: false }, 'AAPL'), 'Sell 1 share of AAPL');
});

test('settling by hand says what will happen', () => {
  const sold = (byHand: { assigned: boolean; price: number }, qty = -1, instrument: PositionView['instrument'] = put) =>
    settleText(position({ instrument, name: 'AAPL put', qty, byHand: { date: '2027-01-14', close: 170, ...byHand } }), '14 Jan');
  assert.equal(
    sold({ assigned: true, price: 0 }),
    '1 contract of AAPL put will be settled as if AAPL had closed at $170.00, its close on 14 Jan. You buy 100 AAPL shares at $182.50 each, $18,250.00 in all. There is no fee. This can’t be undone.',
  );
  assert.match(sold({ assigned: true, price: 0 }, -2, { ...put, right: 'call' }), /You sell 200 AAPL shares at \$182\.50 each/);
  assert.match(sold({ assigned: false, price: 12.5 }, 1), /You are paid \$1,250\.00, \$12\.50 a share/);
  assert.match(sold({ assigned: false, price: 12.5 }), /You pay \$1,250\.00/);
  assert.match(sold({ assigned: false, price: 0 }, 1), /you lose what you paid/);
  assert.match(sold({ assigned: false, price: 0 }), /keep what you were paid/);
});

test('a stopped stock is closed as a whole, and the confirmation dates the price', () => {
  const last = { date: '2026-03-10', price: 150 };
  const positions = [position({ stopped: last }), position({ name: 'AAPL put', instrument: put, qty: -2, stopped: last, frozen: true })];
  const [stock] = stoppedStocks({ positions });
  assert.equal(stock.positions.length, 2);
  assert.deepEqual(frozenStocks({ positions }), []);
  assert.equal(
    closeStoppedText(stock, '10 Mar'),
    'Sells 10 shares of AAPL. Buys back 2 contracts of AAPL put: you pay $6,500.00, $32.50 a share. AAPL is closed at its last known price, $150.00 a share, from 10 Mar. Options are closed at what that price makes them worth, with nothing for time left. There is no fee. Waiting orders on AAPL are cancelled. This can’t be undone.',
  );
});
