import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import { createSavedBook } from '../book/sql-book.ts';
import type { BookAccount, BookDividend, BookTrade } from '../book/types.ts';
import { createEtoro } from '../brokers/etoro/client.ts';
import * as etoro from '../brokers/etoro/fixtures.ts';
import * as ibkr from '../brokers/ibkr/fixtures.ts';
import { readStatement } from '../brokers/ibkr/statement.ts';
import { readXml } from '../brokers/xml.ts';
import { checkCopy, makeCopy } from './format.ts';

const now = new Date('2026-12-31T18:00:00Z');

/** Saves as the app does, then makes a copy, opens it and restores it elsewhere. */
async function copyOf(account: BookAccount, trades: BookTrade[], dividends: BookDividend[]) {
  const book = createSavedBook(memoryDatabase().db, () => now);
  await book.save(account, trades, dividends);
  const data = await book.everything();
  const copy = checkCopy(makeCopy(data, now.toISOString(), {}, []), []);
  const restored = createSavedBook(memoryDatabase().db, () => now);
  await restored.replace(copy.book);
  assert.deepEqual((await restored.everything()).accounts, data.accounts);
  return data;
}

const fromEtoro = async (answers: etoro.Answers) => {
  const answer = await createEtoro({ fetch: etoro.fakeEtoro(answers).fetch, now: () => now })({ broker: 'etoro', userKey: 'invented', publicKey: null }).fetch(null);
  assert.ok(answer.ok);
  return answer;
};

const times = {
  '2026-02-02T10:00:00.1234567Z': '2026-02-02T10:00:00.123Z',
  '2026-02-02T10:00:00.1Z': '2026-02-02T10:00:00.1Z',
  '2026-02-02 10:00:00': '2026-02-02T10:00:00',
  '2026-02-02T10:00:00+0200': '2026-02-02T10:00:00+02:00',
  '2026-02-02T10:00:00.0000000+00:00': '2026-02-02T10:00:00.000+00:00',
  '2026-02-02': '2026-02-02',
};

test('eToro times are read into one shape, whatever the decimals, and can be copied', async () => {
  for (const [given, read] of Object.entries(times)) {
    const answer = await fromEtoro({ history: [{ ...etoro.history[0], closeTimestamp: given }] });
    assert.equal(answer.trades[0].at, read, given);
    // The id stays as the broker sent it, so a trade saved before isn't added twice
    assert.equal(answer.trades[0].id, `50:${given}`);
    await copyOf(answer.account, answer.trades, answer.dividends);
  }
});

test('everything the eToro reader can produce can be copied', async () => {
  const pnl = etoro.portfolio();
  pnl.clientPortfolio.positions[0].openDateTime = '2026-02-30T10:00:00Z';
  const answer = await fromEtoro({
    pnl,
    instruments: { instrumentDisplayDatas: etoro.instruments.instrumentDisplayDatas.map((i) => ({ ...i, instrumentDisplayName: '   ', symbolFull: ' ' })) },
    breakdown: { positions: [{ instrumentId: 101, assetCurrency: 'usd' }, { instrumentId: 102, assetCurrency: 'GBp' }] },
  });
  await copyOf(answer.account, answer.trades, answer.dividends);
});

const statement = (sections: ibkr.Sections) => readStatement(readXml(ibkr.statement(sections))!)!;

test('everything the Interactive Brokers reader can produce can be copied', async () => {
  const usual = statement({});
  await copyOf(usual.account, usual.trades, usual.dividends);

  const odd = statement({
    OpenPositions: [
      '<OpenPosition levelOfDetail="LOT" conid="8" assetCategory="FOP" symbol="ODD P1" underlyingSymbol="ODD" currency="USD" position="1" markPrice="2" costBasisMoney="20" multiplier="12.5" strike="4" expiry="20270115" putCall="P" openDateTime="20261201;235959 EST" description="  " />',
      '<OpenPosition levelOfDetail="LOT" conid="9" assetCategory="STK" symbol="BLNK" isin=" " currency="usd" position="1" markPrice="2" costBasisMoney="2" description=" " />',
    ],
    Trades: ['<Trade levelOfDetail="EXECUTION" tradeID="X1" conid="9" assetCategory="STK" symbol="BLNK" currency="USD" quantity="1" tradePrice="2" dateTime="2026-11-10, 14:15:00" ibCommission="0" />'],
  });
  assert.equal(odd.account.holdings[1].name, 'BLNK');
  await copyOf(odd.account, odd.trades, odd.dividends);

  // A time that is no time is an unreadable statement, not something to save
  assert.equal(readStatement(readXml(ibkr.statement({ Trades: [ibkr.trades[0].replace('20261110;141500', '20261110;996199')] }))!), null);
});

test('what an earlier version saved can still be copied', async () => {
  const answer = await fromEtoro({});
  const pnlTime = '2026-02-02T10:00:00.1234567Z';
  const holding = answer.account.holdings[0];
  const data = await copyOf(
    { ...answer.account, holdings: [{ ...holding, lots: [{ boughtOn: '2026-02-30', qty: holding.qty, price: 1 }] }] },
    [{ ...answer.trades[0], at: pnlTime }],
    [],
  );
  assert.equal(data.trades[0].at, '2026-02-02T10:00:00.123Z');
  assert.equal(data.accounts[0].holdings[0].lots[0].boughtOn, null);
});
