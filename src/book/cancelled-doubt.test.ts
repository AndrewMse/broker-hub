import assert from 'node:assert/strict';
import test from 'node:test';
import { matchSources, settleCancelled } from './cancelled.ts';
import type { BookTrade } from './types.ts';

const sold: BookTrade = {
  id: '1', at: '2026-06-16T03:10:20', broker: 'ibkr', holding: 'ibkr:1', form: 'option',
  qty: -1, price: 4, fee: 0, currency: 'USD', realized: 100, country: 'US',
};
const cancel: BookTrade = { ...sold, id: '1:cancel', at: '2026-06-16T07:00:00', qty: 1, realized: -100 };

test('a numbered cancellation keeps a possible copy in either input order', () => {
  const file = { ...sold, id: 'csv:1', at: '2026-06-15T23:10:00' };
  const { key } = matchSources([file, sold]).unsure[0];
  for (const trades of [[file, sold, cancel], [sold, cancel, file]]) {
    const pending = settleCancelled(trades);
    assert.deepEqual(pending.standing, [file]);
    assert.deepEqual(pending.unclear, [{ cancel, maybe: [file] }]);
    const same = settleCancelled(trades, [{ key, same: true }]);
    assert.deepEqual([same.standing, same.unclear], [[], []]);
    const separate = settleCancelled(trades, [{ key, same: false }]);
    assert.deepEqual([separate.standing, separate.unclear], [[file], []]);
  }
});

test('an unnumbered cancellation also keeps a doubtful copy of the trade it undoes', () => {
  const file = { ...sold, id: 'csv:1', at: '2026-06-15T23:10:00' };
  const undo = { ...cancel, id: '2:cancel' };
  const pending = settleCancelled([sold, file, undo]);
  assert.deepEqual(pending.standing, [file]);
  assert.deepEqual(pending.unclear, [{ cancel: undo, maybe: [file] }]);
});

test('a possible duplicate of a numbered cancellation cannot undo another trade by itself', () => {
  const separate = { ...sold, id: 'csv:2', at: '2026-05-01T12:00:00' };
  const file = { ...cancel, id: 'csv:3:cancel', at: '2026-06-15T23:00:00' };
  const pending = settleCancelled([separate, sold, cancel, file]);
  assert.deepEqual(pending.standing, [separate, file]);
  assert.deepEqual(pending.unclear, [{ cancel, maybe: [file] }]);
});
