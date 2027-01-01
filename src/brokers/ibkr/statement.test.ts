import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readXml } from '../xml.ts';
import { cash, positions, statement, trades } from './fixtures.ts';
import { readDate, readStatement } from './statement.ts';

const read = (xml: string) => readStatement(readXml(xml)!);

test('holdings come from one level of detail, with their lots', () => {
  const got = read(statement())!;
  const by = Object.fromEntries(got.account.holdings.map((h) => [h.id, h]));
  assert.deepEqual(Object.keys(by).sort(), ['ibkr:1', 'ibkr:2', 'ibkr:3', 'ibkr:4', 'ibkr:5']);
  assert.equal(by['ibkr:1'].qty, 10);
  assert.deepEqual(by['ibkr:1'].lots, [
    { boughtOn: '2025-03-10', qty: 6, price: 601 / 6 },
    { boughtOn: '2026-01-05', qty: 4, price: 105 },
  ]);
  assert.equal(by['ibkr:1'].form, 'share');
  assert.equal(by['ibkr:1'].code, 'ACME');
  assert.deepEqual(by['ibkr:1'].stated, { price: 110, on: '2026-12-30' });

  assert.equal(by['ibkr:2'].form, 'option');
  assert.equal(by['ibkr:2'].qty, -2);
  assert.equal(by['ibkr:2'].code, 'ACME');
  assert.deepEqual(by['ibkr:2'].option, { kind: 'put', strike: 90, expiry: '2027-01-15', multiplier: 100 });
  assert.equal(by['ibkr:2'].lots[0].price, 599 / 200);

  assert.equal(by['ibkr:3'].form, 'etf');
  assert.equal(by['ibkr:3'].code, 'WRLD.DE');
  assert.equal(by['ibkr:4'].form, 'cfd');
  assert.equal(by['ibkr:4'].moneyIn, null);
  assert.equal(by['ibkr:4'].code, null);
  // A bond is quoted per 100 of face value: its value comes from the statement, not quantity x quote
  assert.deepEqual(by['ibkr:5'].stated, { price: 0.98, on: '2026-12-30' });
});

test('cash, trades and dividends', () => {
  const got = read(statement())!;
  assert.deepEqual(got.account.cash, [
    { currency: 'EUR', amount: 1500.5 },
    { currency: 'USD', amount: -20 },
  ]);
  assert.equal(got.account.asOf, '2026-12-30');
  assert.equal(got.account.source, 'connected');
  assert.deepEqual(got.trades, [
    { id: 'T1', broker: 'ibkr', holding: 'ibkr:1', form: 'share', at: '2026-11-10T14:15:00', qty: -2, price: 115, fee: 1.3, currency: 'USD', realized: 28.7, country: 'US' },
  ]);
  assert.deepEqual(got.dividends, [
    { id: 'div:1:2026-10-15:USD', broker: 'ibkr', holding: 'ibkr:1', paidOn: '2026-10-15', gross: 12, withheld: 1.2, currency: 'USD', country: 'US' },
  ]);
});

test('the account number and the owner’s name are never read', () => {
  const text = JSON.stringify(read(statement()));
  assert.ok(!text.includes('U0000000') && !text.includes('Invented Person'));
});

test('empty sections are an empty account, missing ones are incomplete', () => {
  const empty = read(statement({ OpenPositions: [], CashReport: [], Trades: [], CashTransactions: [] }))!;
  assert.deepEqual([empty.account.holdings, empty.account.cash, empty.trades, empty.dividends], [[], [], [], []]);
  for (const name of ['OpenPositions', 'CashReport', 'Trades', 'CashTransactions'] as const) {
    assert.equal(read(statement({ [name]: null })), null, name);
  }
});

test('a missing field or an unreadable value is incomplete, never a smaller answer', () => {
  const position = positions[0];
  const cases = [
    ...['levelOfDetail', 'assetCategory', 'symbol', 'currency', 'position'].map((field) => ({
      OpenPositions: [position.replace(new RegExp(`${field}="[^"]*"`), '')],
    })),
    { OpenPositions: [position.replace('position="6"', 'position="six"')] },
    { OpenPositions: [position.replace('markPrice="110"', 'markPrice="1,100"')] },
    { OpenPositions: [position.replace('20250310;101500', '03/04/2025')] },
    { OpenPositions: [positions[3].replace('multiplier="100"', '')] },
    { OpenPositions: [positions[3].replace('expiry="20270115"', '')] },
    // The lots don't add up to the summary
    { OpenPositions: [positions[0], positions[2]] },
    { CashReport: ['<CashReportCurrency currency="EUR" />'] },
    { CashReport: [cash[0]] },
    { Trades: [trades[0].replace('tradeID="T1"', '')] },
    { Trades: [trades[0].replace('ibCommission="-1.25"', '')] },
    { Trades: [trades[2]] },
    { CashTransactions: ['<CashTransaction currency="USD" amount="1" dateTime="20261001" />'] },
  ];
  for (const sections of cases) assert.equal(read(statement(sections)), null, JSON.stringify(sections));
  assert.equal(read(statement({}, 'soon')), null);
  assert.equal(read('<FlexQueryResponse><FlexStatements count="0"/></FlexQueryResponse>'), null);
  assert.equal(read(statement().replace('count="1"', 'count="2"')), null);
});

test('summary rows alone are read when there are no lots', () => {
  const got = read(statement({ OpenPositions: [positions[2]] }))!;
  assert.equal(got.account.holdings[0].qty, 10);
  assert.deepEqual(got.account.holdings[0].lots, []);
});

test('only lots that all have a cost are kept', () => {
  const got = read(statement({ OpenPositions: [positions[0], positions[1].replace('costBasisMoney="420"', '')] }))!;
  assert.deepEqual(got.account.holdings[0].lots, []);
});

test('dates are read only when they can’t be misread', () => {
  assert.equal(readDate('20260105;093000')?.date, '2026-01-05');
  assert.equal(readDate('20260105;093000')?.at, '2026-01-05T09:30:00');
  assert.equal(readDate('2026-01-05, 09:30:00')?.at, '2026-01-05T09:30:00');
  assert.equal(readDate('05-Jan-26')?.date, '2026-01-05');
  for (const bad of ['01/02/2026', '20261301', '20260230', '', 'yesterday']) assert.equal(readDate(bad), null, bad);
});

test('an option trade says what it was on and how it was booked', () => {
  const row = '<Trade levelOfDetail="EXECUTION" tradeID="O1" conid="2" assetCategory="OPT" symbol="ACME  270115P00090000" underlyingSymbol="ACME" underlyingConid="1" underlyingListingExchange="NASDAQ" currency="USD" quantity="2" tradePrice="0" tradeDate="20270115" multiplier="100" strike="90" expiry="20270115" putCall="P" ibCommission="0" notes="A;P" fifoPnlRealized="0" />';
  const got = read(statement({ Trades: [row] }))!.trades[0];
  assert.equal(got.how, 'assigned');
  assert.deepEqual(got.option, { underlying: 'ibkr:1', code: 'ACME', symbol: 'ACME', kind: 'put', strike: 90, expiry: '2027-01-15', multiplier: 100 });
  // A missing detail leaves the extra out, not the statement
  const bare = read(statement({ Trades: [row.replace('multiplier="100"', '')] }))!.trades[0];
  assert.equal(bare.option, undefined);
});
