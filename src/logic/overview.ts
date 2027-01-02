import type { Broker, BrokerData, BrokerId, BrokerSlice, Holding, HeldInstrument, Portfolio, PositionGroup } from '../api/types.ts';

export const STALE_AFTER_DAYS = 30;
const DAY_MS = 86_400_000;

/** Null when nothing is known, also when all that is known is a 0; 0 for an empty list. */
export function sumKnown(values: (number | null)[]): number | null {
  const numbers = values.filter((v): v is number => v !== null);
  return numbers.length < values.length && numbers.every((v) => v === 0) ? null : numbers.reduce((s, v) => s + v, 0);
}

/** A group of brokers' total. An account with nothing in it adds nothing, so its 0 says nothing about the others. */
export function subtotalOf(accounts: { holdingsCount: number; valueBase: number | null }[]): number | null {
  return sumKnown(accounts.filter((a) => a.holdingsCount > 0 || a.valueBase !== 0).map((a) => a.valueBase));
}

/** "1 holding without a known value and 2 cash balances without an exchange rate". Empty when nothing is left out. */
export function leftOutText(holdings: number, cash: number): string {
  return [
    holdings > 0 && (holdings === 1 ? '1 holding without a known value' : `${holdings} holdings without a known value`),
    cash > 0 && (cash === 1 ? '1 cash balance without an exchange rate' : `${cash} cash balances without an exchange rate`),
  ].filter(Boolean).join(' and ');
}

function toUtcDayMs(year: number, monthIndex: number, day: number): number {
  return Date.UTC(year, monthIndex, day);
}

/** Whole calendar days between `asOf` and `now` on the local calendar. Null if `asOf` cannot be read. */
export function calendarDaysOld(asOf: string, now: Date): number | null {
  const todayMs = toUtcDayMs(now.getFullYear(), now.getMonth(), now.getDate());
  if (/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    const [y, m, d] = asOf.split('-').map(Number);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
    return Math.floor((todayMs - check.getTime()) / DAY_MS);
  }
  const parsed = new Date(asOf);
  if (Number.isNaN(parsed.getTime())) return null;
  const asOfMs = toUtcDayMs(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  return Math.floor((todayMs - asOfMs) / DAY_MS);
}

/** Sample data uses a fixed reference date and never triggers the 30-day staleness warning. */
export function isBrokerDataStale(data: Pick<BrokerData, 'asOf' | 'source'>, now: Date): boolean {
  if (data.source === 'sample') return false;
  const age = calendarDaysOld(data.asOf, now);
  return age !== null && age > STALE_AFTER_DAYS;
}

export type LeftOutItem =
  | {
      kind: 'holding';
      id: string;
      broker: Broker;
      instrument: HeldInstrument;
      holding: Holding;
    }
  | {
      kind: 'cash';
      id: string;
      broker: Broker;
      currency: string;
      amount: number;
    };

export interface OverviewBrokerCard {
  slice: BrokerSlice;
  valueBase: number | null;
  cashBase: number | null;
  cash: Portfolio['cash'];
  groups: PositionGroup[];
  holdingsCount: number;
  leftOut: number;
  cashLeftOut: number;
  daysOld: number | null;
  stale: boolean;
}

export interface OverviewTaxSection {
  id: 'foreign' | 'local';
  title: string;
  subtitle: string;
  taxedHere: boolean;
  /** False when no account has been added in this group yet; never shown as zero. */
  hasAccounts: boolean;
  subtotalBase: number | null;
  cashBase: number | null;
  leftOut: number;
  cashLeftOut: number;
  brokers: OverviewBrokerCard[];
}

export interface OverviewModel {
  totalBase: number | null;
  cashBase: number | null;
  byBrokerSections: [OverviewTaxSection, OverviewTaxSection];
  allTogether: {
    totalBase: number | null;
    cashBase: number | null;
    groups: PositionGroup[];
    cash: Portfolio['cash'];
  };
  leftOutCount: number;
  cashLeftOutCount: number;
  leftOutItems: LeftOutItem[];
  staleBrokers: OverviewBrokerCard[];
}

function buildGroup(instrument: HeldInstrument, holdings: Holding[]): PositionGroup {
  const valueBase = sumKnown(holdings.map((h) => h.valueBase));
  const complete = holdings.length > 0 && holdings.every((h) => h.valueBase !== null && h.costBase !== null);
  const cost = complete ? holdings.reduce((s, h) => s + h.costBase!, 0) : 0;
  const returnPct = complete && cost !== 0 ? (valueBase! - cost) / Math.abs(cost) : null;
  return { instrument, holdings, valueBase, returnPct };
}

function sortGroups(groups: PositionGroup[]): PositionGroup[] {
  return [...groups].sort((a, b) => (b.valueBase ?? -Infinity) - (a.valueBase ?? -Infinity));
}

/**
 * Pure calculation for Overview: builds both "By broker" (Foreign / Local sections) and
 * "All together" from the same holdings and cash lines so every view and subtotal reconciles
 * to the exact same `totalBase`.
 */
export function buildOverview(portfolio: Portfolio, now: Date): OverviewModel {
  const brokerMap = new Map<BrokerId, BrokerSlice>(portfolio.byBroker.map((s) => [s.broker.id, s]));
  const activeIds = new Set<BrokerId>(portfolio.byBroker.map((s) => s.broker.id));

  // Keep only holdings and cash belonging to active broker accounts
  const activeGroups: PositionGroup[] = sortGroups(
    portfolio.groups
      .map((g) => ({ instrument: g.instrument, holdings: g.holdings.filter((h) => activeIds.has(h.brokerId)) }))
      .filter((g) => g.holdings.length > 0)
      .map((g) => buildGroup(g.instrument, g.holdings)),
  );
  const activeCash = portfolio.cash.filter((c) => activeIds.has(c.brokerId));

  const allHoldingValues = activeGroups.flatMap((g) => g.holdings.map((h) => h.valueBase));
  const allCashValues = activeCash.map((c) => c.valueBase);
  const totalBase = portfolio.byBroker.length === 0 ? null : sumKnown([...allHoldingValues, ...allCashValues]);
  const cashBase = portfolio.byBroker.length === 0 ? null : sumKnown(allCashValues);

  // recompute broker cards from the exact same atomic holdings + cash
  const brokerCards: OverviewBrokerCard[] = portfolio.byBroker.map((slice) => {
    const brokerId = slice.broker.id;
    const groups = sortGroups(
      activeGroups
        .map((g) => ({ instrument: g.instrument, holdings: g.holdings.filter((h) => h.brokerId === brokerId) }))
        .filter((g) => g.holdings.length > 0)
        .map((g) => buildGroup(g.instrument, g.holdings)),
    );
    const holdings = groups.flatMap((g) => g.holdings);
    const cash = activeCash.filter((c) => c.brokerId === brokerId);
    const holdingValues = holdings.map((h) => h.valueBase);
    const cashValues = cash.map((c) => c.valueBase);
    const valueBase = sumKnown([...holdingValues, ...cashValues]);
    const brokerCashBase = cash.length === 0 ? 0 : sumKnown(cashValues);
    const leftOut = holdingValues.filter((v) => v === null).length;
    const cashLeftOut = cashValues.filter((v) => v === null).length;
    const share = valueBase !== null && totalBase !== null && totalBase > 0 ? valueBase / totalBase : null;

    return {
      slice: { ...slice, valueBase, share, leftOut },
      valueBase,
      cashBase: brokerCashBase,
      cash,
      groups,
      holdingsCount: holdings.length,
      leftOut,
      cashLeftOut,
      daysOld: slice.source === 'sample' ? null : calendarDaysOld(slice.asOf, now),
      stale: isBrokerDataStale(slice, now),
    };
  });

  const makeSection = (id: 'foreign' | 'local', title: string, subtitle: string, taxedHere: boolean): OverviewTaxSection => {
    const brokers = brokerCards.filter((b) => b.slice.broker.taxedHere === taxedHere);
    if (brokers.length === 0) {
      return {
        id,
        title,
        subtitle,
        taxedHere,
        hasAccounts: false,
        subtotalBase: null,
        cashBase: null,
        leftOut: 0,
        cashLeftOut: 0,
        brokers: [],
      };
    }
    const sectionHoldingValues = brokers.flatMap((b) => b.groups.flatMap((g) => g.holdings.map((h) => h.valueBase)));
    const sectionCashValues = brokers.flatMap((b) => b.cash.map((c) => c.valueBase));
    return {
      id,
      title,
      subtitle,
      taxedHere,
      hasAccounts: true,
      subtotalBase: sumKnown([...sectionHoldingValues, ...sectionCashValues]),
      cashBase: sectionCashValues.length === 0 ? 0 : sumKnown(sectionCashValues),
      leftOut: brokers.reduce((s, b) => s + b.leftOut, 0),
      cashLeftOut: brokers.reduce((s, b) => s + b.cashLeftOut, 0),
      brokers,
    };
  };

  const foreign = makeSection('foreign', 'Foreign brokers', 'You declare the tax yourself', false);
  const local = makeSection('local', 'Local brokers', 'Tax is withheld at the broker', true);

  const leftOutItems: LeftOutItem[] = [
    ...activeGroups.flatMap((g) =>
      g.holdings
        .filter((h) => h.valueBase === null)
        .map((holding): LeftOutItem => ({
          kind: 'holding',
          id: holding.id,
          broker: brokerMap.get(holding.brokerId)!.broker,
          instrument: g.instrument,
          holding,
        })),
    ),
    ...activeCash
      .filter((c) => c.valueBase === null)
      .map((c): LeftOutItem => ({
        kind: 'cash',
        id: `cash:${c.brokerId}:${c.currency}`,
        broker: brokerMap.get(c.brokerId)!.broker,
        currency: c.currency,
        amount: c.amount,
      })),
  ];

  return {
    totalBase,
    cashBase,
    byBrokerSections: [foreign, local],
    allTogether: {
      totalBase,
      cashBase,
      groups: activeGroups,
      cash: activeCash,
    },
    leftOutCount: leftOutItems.filter((i) => i.kind === 'holding').length,
    cashLeftOutCount: leftOutItems.filter((i) => i.kind === 'cash').length,
    leftOutItems,
    staleBrokers: brokerCards.filter((b) => b.stale),
  };
}
