import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStandInConnections } from '../../brokers/standin.ts';
import { createStandInAnswers } from './answers.ts';
import { createStandInBook, standInAccounts } from './book.ts';

const now = new Date('2026-06-15T12:00:00Z');
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('the accounts hold the awkward cases screens must show', () => {
  const holdings = standInAccounts(now).flatMap((a) => a.holdings);
  assert.deepEqual(standInAccounts(now).map((a) => a.broker), ['ibkr', 'etoro', 'xtb']);
  assert.ok(holdings.some((h) => h.form === 'cfd' && h.moneyIn !== null));
  assert.ok(holdings.some((h) => h.option && h.qty < 0));
  assert.ok(holdings.some((h) => h.stated === null));
  assert.equal(new Set(holdings.filter((h) => h.isin === 'US0378331005').map((h) => h.broker)).size, 2);
});

test('brokers add up to the total, and a holding without a price is counted as left out', async () => {
  const answers = createStandInAnswers(createStandInBook(now));
  const p = await answers.portfolio!('USD');
  near(p.byBroker.reduce((s, b) => s + b.valueBase!, 0), p.totalBase!);
  near(p.groups.reduce((s, g) => s + (g.valueBase ?? 0), 0) + p.cashBase!, p.totalBase!);
  assert.equal(p.leftOut, 1);
  assert.ok(p.groups.some((g) => g.valueBase === null && g.returnPct === null));
  const e = await answers.exposure!('USD');
  assert.equal(e.netLiquidation, p.totalBase);
  assert.equal(e.betaWeighted, null);
  assert.equal(e.stocks.find((s) => s.instrument.symbol === 'AAPL')?.options, null);
  assert.ok(e.bySector.some((b) => b.label === 'Unknown'));
});

test('a stand-in connection can return every problem and saves nothing when it fails', async () => {
  const book = createStandInBook(now, []);
  const connections = createStandInConnections(book, () => now);
  for (const problem of ['offline', 'badKey', 'expiredKey', 'notAllowed', 'busy', 'notReady', 'incomplete'] as const) {
    const keys = { broker: 'etoro', userKey: problem, publicKey: null } as const;
    assert.deepEqual(await connections.open(keys).test(), { ok: false, problem });
    assert.deepEqual(await connections.connect(keys), { ok: false, problem });
  }
  assert.deepEqual(await book.accounts(), []);

  assert.deepEqual(await connections.connect({ broker: 'ibkr', queryNumber: '1', token: 'later:expiredKey' }), { ok: true });
  assert.equal((await book.accounts()).length, 1);
  assert.deepEqual(await connections.refresh('ibkr'), { ok: false, problem: 'expiredKey' });
  assert.deepEqual(await connections.status('ibkr'), { connected: true, problem: 'expiredKey' });
  assert.equal((await book.accounts()).length, 1);

  await connections.disconnect('ibkr', true);
  assert.deepEqual(await book.accounts(), []);
});
