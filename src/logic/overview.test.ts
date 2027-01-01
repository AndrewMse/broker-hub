import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createStandInAnswers } from '../book/standin/answers.ts';
import { createStandInBook, standInAccounts } from '../book/standin/book.ts';
import type { BookAccount } from '../book/types.ts';
import { brokerInfo } from '../brokers/info.ts';
import { buildOverview, calendarDaysOld, isBrokerDataStale, leftOutText, STALE_AFTER_DAYS } from './overview.ts';

const now = new Date(2026, 5, 15, 12, 0, 0); // 15 Jun 2026 local
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('both views and both tax subtotals add up to the exact same total', async () => {
  const book = createStandInBook(now);
  const answers = createStandInAnswers(book);
  const portfolio = await answers.portfolio!('EUR');
  const view = buildOverview(portfolio, now);

  const [foreign, local] = view.byBrokerSections;
  assert.equal(foreign.hasAccounts, true);
  assert.equal(local.hasAccounts, true);
  assert.deepEqual(
    foreign.brokers.map((b) => b.slice.broker.id),
    ['ibkr', 'etoro'],
  );
  assert.deepEqual(
    local.brokers.map((b) => b.slice.broker.id),
    ['xtb'],
  );

  // Subtotals add up to totalBase
  near(foreign.subtotalBase! + local.subtotalBase!, view.totalBase!);
  near(view.totalBase!, portfolio.totalBase!);

  // Broker cards in each section add up to that section's subtotal
  near(
    foreign.brokers.reduce((s, b) => s + b.valueBase!, 0),
    foreign.subtotalBase!,
  );
  near(
    local.brokers.reduce((s, b) => s + b.valueBase!, 0),
    local.subtotalBase!,
  );

  // "All together" groups + cash add up to the exact same totalBase
  const allTogetherHoldings = view.allTogether.groups.reduce((s, g) => s + (g.valueBase ?? 0), 0);
  near(allTogetherHoldings + (view.allTogether.cashBase ?? 0), view.totalBase!);

  // Apple is one row in "All together" (across IBKR and eToro) and separate per broker in "By broker"
  const appleTogether = view.allTogether.groups.find((g) => g.instrument.symbol === 'AAPL')!;
  assert.equal(appleTogether.holdings.length, 3); // IBKR share + IBKR put + eToro share
  const ibkrApple = foreign.brokers.find((b) => b.slice.broker.id === 'ibkr')!.groups.find((g) => g.instrument.symbol === 'AAPL')!;
  const etoroApple = foreign.brokers.find((b) => b.slice.broker.id === 'etoro')!.groups.find((g) => g.instrument.symbol === 'AAPL')!;
  assert.equal(ibkrApple.holdings.length, 2);
  assert.equal(etoroApple.holdings.length, 1);
  near(ibkrApple.valueBase! + etoroApple.valueBase!, appleTogether.valueBase!);

  // Left-out items list the exact unpriced holding so the owner can see which one
  assert.equal(view.leftOutCount, 1);
  assert.equal(view.leftOutItems.length, 1);
  assert.equal(view.leftOutItems[0].kind, 'holding');
  if (view.leftOutItems[0].kind === 'holding') {
    assert.equal(view.leftOutItems[0].instrument.name, 'Invented Company Without a Price');
    assert.equal(view.leftOutItems[0].broker.id, 'ibkr');
  }
});

test('a stock held at both a foreign broker and a local broker still reconciles in both views', async () => {
  const accounts: BookAccount[] = [
    {
      broker: 'ibkr',
      source: 'connected',
      asOf: '2026-06-14',
      cash: [{ currency: 'USD', amount: 200 }],
      holdings: [
        {
          id: 'ibkr-msft',
          broker: 'ibkr',
          code: 'MSFT',
          isin: 'US5949181045',
          name: 'Microsoft',
          form: 'share',
          qty: 5,
          currency: 'USD',
          lots: [{ boughtOn: '2025-01-10', qty: 5, price: 400 }],
          moneyIn: null,
          option: null,
          stated: { price: 500, on: '2026-06-14' },
        },
      ],
    },
    {
      broker: 'xtb',
      source: 'typed',
      asOf: '2026-06-15',
      cash: [{ currency: 'USD', amount: 100 }],
      holdings: [
        {
          id: 'xtb-msft',
          broker: 'xtb',
          code: 'MSFT',
          isin: 'US5949181045',
          name: 'Microsoft',
          form: 'share',
          qty: 3,
          currency: 'USD',
          lots: [{ boughtOn: '2025-04-10', qty: 3, price: 420 }],
          moneyIn: null,
          option: null,
          stated: { price: 500, on: '2026-06-15' },
        },
      ],
    },
  ];
  const answers = createStandInAnswers(createStandInBook(now, accounts));
  const portfolio = await answers.portfolio!('USD');
  const view = buildOverview(portfolio, now);
  const [foreign, local] = view.byBrokerSections;

  assert.equal(view.allTogether.groups.length, 1);
  assert.equal(view.allTogether.groups[0].holdings.length, 2);
  near(foreign.subtotalBase!, 5 * 500 + 200);
  near(local.subtotalBase!, 3 * 500 + 100);
  near(foreign.subtotalBase! + local.subtotalBase!, view.totalBase!);
  near(view.allTogether.groups[0].valueBase! + view.allTogether.cashBase!, view.totalBase!);
});

test('brokers with no account yet never show as zero: only foreign or only local', async () => {
  const onlyForeign = standInAccounts(now).filter((a) => !brokerInfo[a.broker].taxedHere);
  const foreignPortfolio = await createStandInAnswers(createStandInBook(now, onlyForeign)).portfolio!('USD');
  const foreignView = buildOverview(foreignPortfolio, now);
  assert.equal(foreignView.byBrokerSections[0].hasAccounts, true);
  assert.equal(foreignView.byBrokerSections[1].hasAccounts, false);
  assert.equal(foreignView.byBrokerSections[1].subtotalBase, null);
  assert.deepEqual(foreignView.byBrokerSections[1].brokers, []);
  near(foreignView.byBrokerSections[0].subtotalBase!, foreignView.totalBase!);

  const onlyLocal = standInAccounts(now).filter((a) => brokerInfo[a.broker].taxedHere);
  const localPortfolio = await createStandInAnswers(createStandInBook(now, onlyLocal)).portfolio!('RON');
  const localView = buildOverview(localPortfolio, now);
  assert.equal(localView.byBrokerSections[0].hasAccounts, false);
  assert.equal(localView.byBrokerSections[0].subtotalBase, null);
  assert.deepEqual(localView.byBrokerSections[0].brokers, []);
  assert.equal(localView.byBrokerSections[1].hasAccounts, true);
  near(localView.byBrokerSections[1].subtotalBase!, localView.totalBase!);
});

test('when every holding lacks a price and there is no cash, total stays null (never 0)', async () => {
  const unpricedOnly: BookAccount[] = [
    {
      broker: 'xtb',
      source: 'typed',
      asOf: '2026-06-15',
      cash: [],
      holdings: [
        {
          id: 'xtb-offline',
          broker: 'xtb',
          code: 'OFF.RO',
          isin: null,
          name: 'Saved Offline Holding',
          form: 'share',
          qty: 12,
          currency: 'RON',
          lots: [{ boughtOn: '2026-01-15', qty: 12, price: 10 }],
          moneyIn: null,
          option: null,
          stated: null,
        },
      ],
    },
  ];
  const p = await createStandInAnswers(createStandInBook(now, unpricedOnly)).portfolio!('RON');
  const view = buildOverview(p, now);
  assert.equal(view.totalBase, null);
  assert.equal(view.byBrokerSections[1].subtotalBase, null);
  assert.equal(view.leftOutCount, 1);
});

test('staleness warns after 30 days on real accounts and never on sample data', () => {
  assert.equal(calendarDaysOld('2026-06-15', now), 0);
  assert.equal(calendarDaysOld('2026-05-16', now), STALE_AFTER_DAYS);
  assert.equal(calendarDaysOld('2026-05-15', now), STALE_AFTER_DAYS + 1);

  assert.equal(isBrokerDataStale({ asOf: '2026-05-16', source: 'typed' }, now), false);
  assert.equal(isBrokerDataStale({ asOf: '2026-05-15', source: 'typed' }, now), true);
  assert.equal(isBrokerDataStale({ asOf: '2026-05-15', source: 'connected' }, now), true);
  assert.equal(isBrokerDataStale({ asOf: '2025-01-01', source: 'sample' }, now), false);
});

test('what is left out names holdings, cash, or both', () => {
  assert.equal(leftOutText(0, 0), '');
  assert.equal(leftOutText(0, 1), '1 cash balance without an exchange rate');
  assert.equal(leftOutText(2, 1), '2 holdings without a known value and 1 cash balance without an exchange rate');
});
