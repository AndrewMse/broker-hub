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
  assert.deepEqual(s.dividends, [{ id: 'div:265598:2026-05-01:USD', broker: 'ibkr', holding: 'ibkr:265598', paidOn: '2026-05-01', gross: 25, withheld: 2.5, currency: 'USD', country: 'US', name: 'APPLE INC', rows: [{ gross: 25, withheld: 0, from: '2026-01-01', to: '2026-12-24' }, { gross: 0, withheld: 2.5, from: '2026-01-01', to: '2026-12-24' }] }]);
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
  const connection = [4, 6].map((q, i) => sale({ id: `100${i}`, holding: 'ibkr:265598', at: '2026-03-02T10:00:00', qty: -q, price: 200, realized: [479.6, 719.4][i] }));
  const preview = previewImport(s, connection, [{ ...s.dividends[0] }]);
  assert.deepEqual([preview.newTrades.length, preview.tradesAlreadyThere, preview.newDividends.length], [2, 1, 0]);
});

test('import saves every trade the book doesn’t have, and counts the saved ones truly', () => {
  const s = readActivityStatement(file);
  // The same day and holding, but another sale
  const other = sale({ id: '2001', holding: 'ibkr:265598', at: '2026-03-02T11:00:00', qty: -20, price: 210, realized: 500 });
  const preview = previewImport(s, [other], []);
  assert.deepEqual([preview.newTrades.length, preview.tradesAlreadyThere], [3, 0]);
});

test('a dividend with a small letter in its code is read, and every skipped row is counted', () => {
  const rows = [
    'Dividends,Data,USD,2026-06-01,NOVOb(DK0062498333) Cash Dividend DKK 1.00 per Share (Ordinary Dividend),7',
    'Dividends,Data,USD,2026-06-02,Something without a number,5',
    'Dividends,Data,USD,,AAPL(US0378331005) Cash Dividend,5',
    'Withholding Tax,Data,USD,2026-06-03,Withholding @ 20% on Credit Interest,-1,',
  ];
  const s = readActivityStatement(`${file}Dividends,Header,Currency,Date,Description,Amount\n${rows.slice(0, 3).join('\n')}\nWithholding Tax,Header,Currency,Date,Description,Amount,Code\n${rows[3]}\n`);
  assert.deepEqual(s.dividends.map((d) => [d.name, d.gross, d.country]).at(-1), ['NOVOb', 7, 'DK']);
  assert.deepEqual([s.skipped.unreadable, s.skipped.otherPayments], [2, 2]);
});

test('on a day with one doubtful row, the rows surely saved still count as already saved', () => {
  const s = readActivityStatement(file);
  const own = [
    // The file's sale, exactly
    sale({ id: '1', holding: 'ibkr:265598', at: '2026-03-02T10:00:00', qty: -10, price: 200, realized: 1199 }),
    // Another on the same day that the file doesn't have
    sale({ id: '2', holding: 'ibkr:265598', at: '2026-03-02T14:00:00', qty: -1, price: 205, realized: 5 }),
  ];
  const extra = 'Trades,Data,Order,Stocks,USD,AAPL,"2026-03-02, 15:00:00",-2,207,201,414,-1,-80,9,0,C\n';
  const preview = previewImport(readActivityStatement(file.replace('Trades,SubTotal', `${extra}Trades,SubTotal`)), own, []);
  assert.deepEqual([preview.newTrades.length, preview.tradesAlreadyThere], [s.trades.length, 1]);
});

test('a trade line with a damaged label is counted as unreadable, not dropped', () => {
  const row = (type: string, kind: string) => `Trades,${type},${kind},Stocks,USD,AAPL,"2026-04-02, 10:00:00",-1,200,201,200,-1,-80,119,0,C\n`;
  const skipped = (line: string) => readActivityStatement(file.replace('Trades,SubTotal', `${line}Trades,SubTotal`)).skipped.unreadable;
  assert.deepEqual([skipped(row('D?ta', 'Order')), skipped(row('Data', 'Ord?r')), skipped(row('Data', 'Trade')), skipped(row('SubTotal', ''))], [1, 1, 0, 0]);
});
