import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, put, share } from '../../practice/fixtures.ts';
import { readParams } from './params.ts';
import { atExpiry, madeText, orderTitle, priceText, resultWords } from './words.ts';

test('what expiry does is said only for what the order opens', () => {
  assert.match(atExpiry(put(180), 'sell', { openingQty: 2, shrinks: false }, 2), /below \$180\.00.*buy 200 AAPL shares.*\$36,000\.00/);
  assert.match(atExpiry(call(220), 'sell', { openingQty: 1, shrinks: false }, 1), /above \$220\.00.*100 of your AAPL shares are sold/);
  assert.match(atExpiry(call(220), 'buy', { openingQty: 0, shrinks: false }, 1), /paid the difference/);
  assert.equal(atExpiry(put(180), 'buy', { openingQty: 0, shrinks: true }, 1), '');
  assert.equal(atExpiry(put(180), 'sell', { openingQty: 0, shrinks: true }, 1), '');
  assert.equal(atExpiry(share('AAPL'), 'buy', { openingQty: 0, shrinks: false }, 1), '');
});

test('titles, prices and results in plain words', () => {
  assert.equal(orderTitle(put(180), 'buy', 1, true), 'Buy back 1 contract of AAPL $180 put, 20 Mar 2026');
  assert.equal(orderTitle(share('AAPL'), 'sell', 2.5, false), 'Sell 2.5 shares of AAPL');
  assert.deepEqual([priceText(3.5), priceText(0.0123), priceText(1200)], ['$3.50', '$0.0123', '$1,200.00']);
  assert.deepEqual([madeText(12), madeText(-3), madeText(0)], ['Makes $12.00', 'Loses $3.00', 'Breaks even']);
  assert.equal(resultWords({ status: 'refused', problem: { code: 'paused', message: 'Paused.' }, order: null }).text, 'Paused.');
  assert.equal(resultWords({ status: 'notPlaced', problem: null, order: null }).title, 'Not placed');
});

test('route parameters', () => {
  assert.deepEqual(readParams({ symbol: 'aapl', kind: 'option', right: 'put', strike: '250', expiry: '2027-01-29', close: '1' }), {
    symbol: 'AAPL',
    side: null,
    option: true,
    right: 'put',
    strike: 250,
    expiry: '2027-01-29',
    close: true,
    id: '',
  });
  const junk = readParams({ symbol: 'not a stock', side: 'short', strike: '-1', expiry: 'soon' });
  assert.deepEqual([junk.symbol, junk.side, junk.strike, junk.expiry, junk.option], ['', null, null, '', false]);
});
