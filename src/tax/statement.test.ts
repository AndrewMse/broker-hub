import assert from 'node:assert/strict';
import test from 'node:test';
import { previewImport, readActivityStatement } from './statement.ts';
import { file, sale } from './fixtures.ts';

test('reads every trade once, with its country, and never the name or account', () => {
  const s = readActivityStatement(file);
  assert.deepEqual([s.from, s.to, s.skipped], ['2026-01-01', '2026-12-24', { forex: 1, unreadable: 0, otherPayments: 1 }]);
  assert.deepEqual(
    s.trades.map((t) => [t.holding, t.qty, t.realized, t.fee, t.country, t.at.slice(0, 10)]),
    [['ibkr:265598', -10, 1199, 1, 'US', '2026-03-02'], ['ibkr:265598', 10, 0, 1, 'US', '2026-02-02'], ['ibkr:700001', 1, 150, 0, 'US', '2026-03-20']],
  );
  assert.deepEqual(s.instruments.map((i) => i.kind), ['share', 'option']);
  assert.deepEqual(s.dividends, [{ id: 'div:265598:2026-05-01:USD', broker: 'ibkr', holding: 'ibkr:265598', paidOn: '2026-05-01', gross: 25, withheld: 2.5, currency: 'USD', country: 'US', name: 'APPLE INC' }]);
  assert.doesNotMatch(JSON.stringify(s), /Invented Person|U0000000/);
});

test('refuses other files in plain words', () => {
  assert.throws(() => readActivityStatement('a,b\n1,2\n'), /doesn’t look like/);
  assert.throws(() => readActivityStatement('x'.repeat(20_000_001)), /too large/);
});

test('two identical trades in one file both count, and adding the file again adds nothing', () => {
  const row = 'Trades,Data,Order,Stocks,USD,AAPL,"2026-04-02, 10:00:00",-1,200,201,200,-1,-80,119,0,C\n';
  const s = readActivityStatement(file.replace('Trades,SubTotal', `${row}${row}Trades,SubTotal`));
  const first = previewImport(s, [], []);
  assert.deepEqual([first.newTrades.length, new Set(first.newTrades.map((t) => t.id)).size, first.tradesAlreadyThere], [5, 5, 0]);
  const again = previewImport(s, first.newTrades, first.newDividends);
  assert.deepEqual([again.newTrades.length, again.tradesAlreadyThere, again.newDividends.length, again.dividendsAlreadyThere], [0, 5, 0, 1]);
});

test('trades the connection already has are not added twice, even reported in parts', () => {
  const s = readActivityStatement(file);
  const connection = [4, 6].map((q, i) => sale({ id: `100${i}`, holding: 'ibkr:265598', at: '2026-03-02T10:00:00', qty: -q }));
  const preview = previewImport(s, connection, [{ ...s.dividends[0] }]);
  assert.deepEqual([preview.newTrades.length, preview.tradesAlreadyThere, preview.newDividends.length], [2, 1, 0]);
});
