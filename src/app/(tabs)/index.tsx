import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NotAvailableError } from '@/api/errors';
import { useDataMode } from '@/api/mode';
import { useBookAccounts, useHistory, usePortfolio, useTaxYear } from '@/api/queries';
import { ranges, type Broker, type BrokerId, type Currency, type Range } from '@/api/types';
import { book, connections } from '@/book/current';
import { findSplits } from '@/book/split-actions';
import type { Connected, ConnectProblem } from '@/brokers/types';
import { BarFieldChart } from '@/components/BarFieldChart';
import { BrokerDisc } from '@/components/BrokerDisc';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { IconButton } from '@/components/IconButton';
import { FormPill } from '@/components/Pill';
import { PositionGroupRow } from '@/components/PositionGroupRow';
import { PracticeLink } from '@/components/practice/PracticeLink';
import { ScreenHeader } from '@/components/ScreenHeader';
import { SplitBar } from '@/components/SplitBar';
import { SplitQuestionCard } from '@/components/SplitQuestionCard';
import { TodayCard } from '@/components/moved/TodayCard';
import { LoadError, Loading } from '@/components/States';
import { useStockCode } from '@/components/stock/use-stock-code';
import { SwitchTabs } from '@/components/SwitchTabs';
import { TaxCard } from '@/components/tax/TaxCard';
import { Text } from '@/components/Text';
import { WorthALook } from '@/components/worth/WorthALook';
import { missingValue, dataDate, money, moneyOrUnknown, optionLabel, percent, quantity } from '@/lib/format';
import { describeConnectProblem } from '@/logic/connect-problems';
import { buildOverview, type LeftOutItem, type OverviewBrokerCard, type OverviewTaxSection } from '@/logic/overview';
import { color, flagPalette, radius, space } from '@/theme/tokens';

type Grouping = 'byBroker' | 'together';
const connectedIds: Connected[] = ['ibkr', 'etoro'];

export default function Overview() {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.35;
  const queryClient = useQueryClient();
  const mode = useDataMode();

  const [range, setRange] = useState<Range>('1M');
  const [grouping, setGrouping] = useState<Grouping>('byBroker');
  const [showLeftOut, setShowLeftOut] = useState(false);
  const [refreshingBrokers, setRefreshingBrokers] = useState(false);
  const [refreshFailures, setRefreshFailures] = useState<{ broker: Connected; problem: ConnectProblem }[]>([]);
  const [dismissedSplits, setDismissedSplits] = useState<Record<string, boolean>>({});
  const refreshLock = useRef(false);

  const portfolio = usePortfolio();
  const history = useHistory('portfolio', range);
  const tax = useTaxYear(2026);
  const bookAccounts = useBookAccounts();
  const savedTotals = useQuery({
    queryKey: [mode, 'savedDayTotals'],
    queryFn: async () => (await book.everything()).totals,
    enabled: mode === 'real',
  });
  const accountsStamp = (bookAccounts.data ?? []).map((a) => `${a.broker}:${a.asOf}:${a.holdings.length}`).join('|');
  const pendingSplits = useQuery({
    queryKey: [mode, 'pendingSplits', accountsStamp],
    queryFn: findSplits,
    enabled: mode === 'real',
  });

  const p = portfolio.data;
  const view = useMemo(() => (p ? buildOverview(p, new Date()) : null), [p]);
  const brokers = useMemo(() => new Map<BrokerId, Broker>(p?.byBroker.map((s) => [s.broker.id, s.broker]) ?? []), [p]);

  const seriesPoints = history.data?.v.length ?? 0;
  const savedDaysForCurrency = useMemo(
    () => (savedTotals.data ?? []).filter((d) => !p || d.currency === p.currency).length,
    [savedTotals.data, p],
  );
  const rawChange =
    seriesPoints >= 2 && history.data && history.data.v[0] > 0
      ? history.data.v[seriesPoints - 1] / history.data.v[0] - 1
      : null;
  const change = rawChange !== null && Number.isFinite(rawChange) ? rawChange : null;
  const changedDays = useMemo(
    () => (savedTotals.data ?? []).filter((d) => d.changed && (!p || d.currency === p.currency)),
    [savedTotals.data, p],
  );
  const visibleSplits = (pendingSplits.data ?? []).filter((s) => !dismissedSplits[`${s.broker}:${s.holding}:${s.date}`]);
  const holdingsById = useMemo(
    () => new Map((bookAccounts.data ?? []).flatMap((a) => a.holdings.map((h) => [`${a.broker}:${h.id}`, h] as const))),
    [bookAccounts.data],
  );

  // What the total leaves out, the chart leaves out too
  const chartLeavesOut = view?.leftOutCount
    ? 'Holdings without a known value aren’t in the chart, just as they aren’t in the total.'
    : view?.cashLeftOutCount
      ? 'Cash without an exchange rate isn’t in the chart, just as it isn’t in the total.'
      : null;

  async function onPullRefresh() {
    if (refreshLock.current) return;
    refreshLock.current = true;
    setRefreshingBrokers(true);
    try {
      const failures: { broker: Connected; problem: ConnectProblem }[] = [];
      if (mode === 'real') {
        for (const id of connectedIds) {
          let isConnected = false;
          try {
            isConnected = (await connections.status(id)).connected;
          } catch {
            isConnected = false;
          }
          if (!isConnected) continue;
          try {
            const outcome = await connections.refresh(id);
            if (!outcome.ok) failures.push({ broker: id, problem: outcome.problem });
          } catch (err) {
            if (!(err instanceof NotAvailableError)) {
              failures.push({ broker: id, problem: 'offline' });
            }
          }
        }
      }
      setRefreshFailures(failures);
      await queryClient.invalidateQueries({ queryKey: [mode, 'connection'] });
      await Promise.all([
        portfolio.refetch(),
        history.refetch(),
        tax.refetch(),
        mode === 'real' ? savedTotals.refetch() : Promise.resolve(),
        mode === 'real' ? pendingSplits.refetch() : Promise.resolve(),
      ]);
    } finally {
      setRefreshingBrokers(false);
      refreshLock.current = false;
    }
  }

  const leftOutSummary = view
    ? [
        view.leftOutCount > 0 &&
          (view.leftOutCount === 1 ? '1 holding without a known value' : `${view.leftOutCount} holdings without a known value`),
        view.cashLeftOutCount > 0 &&
          (view.cashLeftOutCount === 1 ? '1 cash balance without an exchange rate' : `${view.cashLeftOutCount} cash balances without an exchange rate`),
      ]
        .filter(Boolean)
        .join(' and ')
    : '';

  return (
    <ScrollView
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingHorizontal: space.gutter, paddingBottom: 36, gap: space.xl }}
      refreshControl={<RefreshControl refreshing={refreshingBrokers || portfolio.isRefetching} onRefresh={onPullRefresh} tintColor={color.accent} />}
    >
      <ScreenHeader
        title="Portfolio"
        right={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <IconButton icon="calendar" label="Earnings and dividend calendar" onPress={() => router.push('/calendar')} />
            <IconButton icon="settings" label="Settings" onPress={() => router.push('/settings')} />
          </View>
        }
      />

      {mode === 'sample' && (
        <View
          style={{
            backgroundColor: color.surface,
            borderRadius: radius.panel,
            borderWidth: 1,
            borderColor: color.accentMid,
            padding: 16,
            gap: 12,
          }}
        >
          <View style={{ gap: 4 }}>
            <Text variant="body" weight="semibold">
              Add your first account
            </Text>
            <Text variant="secondary" tone="inkMuted">
              You are viewing sample figures right now. Connect Interactive Brokers or eToro, or type in XTB, to switch the whole app to your own portfolio.
            </Text>
          </View>
          <Button label="Add an account" onPress={() => router.push('/(tabs)/brokers')} />
        </View>
      )}

      {portfolio.isPending && <Loading />}
      {portfolio.isError && <LoadError what="your portfolio" error={portfolio.error} onRetry={() => portfolio.refetch()} />}

      {p && view && (
        <>
          <View style={{ gap: 6, marginTop: -6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
              <Text
                variant="hero"
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.55}
                style={{ maxWidth: '100%' }}
                accessibilityLabel={`Total value ${moneyOrUnknown(view.totalBase, p.currency)}`}
              >
                {moneyOrUnknown(view.totalBase, p.currency)}
              </Text>
              {change !== null && (
                <Text variant="body" weight="regular" tone={change >= 0 ? 'gain' : 'loss'} style={{ marginBottom: 7 }}>
                  {percent(change)}
                </Text>
              )}
            </View>
            <Text variant="secondary" tone="inkMuted">
              {p.byBroker.length === 0
                ? 'No broker accounts added yet'
                : `Across ${p.byBroker.length === 1 ? '1 broker' : `${p.byBroker.length} brokers`}, including ${moneyOrUnknown(view.cashBase, p.currency, { decimals: 0 })} cash`}
            </Text>

            {view.leftOutItems.length > 0 && (
              <View
                style={{
                  marginTop: 4,
                  backgroundColor: flagPalette.high.bg,
                  borderRadius: radius.row,
                  borderWidth: 1,
                  borderColor: 'rgba(224, 79, 95, 0.25)',
                  overflow: 'hidden',
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showLeftOut }}
                  accessibilityLabel={`Not in the total: ${leftOutSummary}. ${showLeftOut ? 'Hide which items are left out' : 'Show which items are left out'}`}
                  onPress={() => setShowLeftOut((v) => !v)}
                  style={({ pressed }) => ({
                    minHeight: 48,
                    paddingHorizontal: 14,
                    paddingVertical: 10,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    opacity: pressed ? 0.75 : 1,
                  })}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text variant="secondary" weight="medium" tone={flagPalette.high.fg}>
                      Not in the total: {leftOutSummary}.
                    </Text>
                    <Text variant="small" tone={flagPalette.high.fg}>
                      {showLeftOut ? 'Hide list' : 'Tap to see which'}
                    </Text>
                  </View>
                  <View style={{ transform: [{ rotate: showLeftOut ? '180deg' : '0deg' }] }}>
                    <Icon name="chevron-down" size={18} tint={flagPalette.high.fg} />
                  </View>
                </Pressable>

                {showLeftOut && (
                  <View style={{ backgroundColor: color.surface, borderTopWidth: 1, borderTopColor: color.line, paddingHorizontal: 14, paddingVertical: 6 }}>
                    {view.leftOutItems.map((item, index) => (
                      <LeftOutRow key={item.id} item={item} first={index === 0} />
                    ))}
                  </View>
                )}
              </View>
            )}
          </View>

          {mode === 'real' && <TodayCard />}

          {visibleSplits.length > 0 && (
            <View style={{ gap: space.m }}>
              {visibleSplits.map((pending) => (
                <SplitQuestionCard
                  key={`${pending.broker}:${pending.holding}:${pending.date}`}
                  pending={pending}
                  holding={holdingsById.get(`${pending.broker}:${pending.holding}`)}
                  onApplied={async () => {
                    await queryClient.invalidateQueries();
                  }}
                  onDismiss={() =>
                    setDismissedSplits((prev) => ({ ...prev, [`${pending.broker}:${pending.holding}:${pending.date}`]: true }))
                  }
                />
              ))}
            </View>
          )}

          {mode === 'real' && <WorthALook />}

          {refreshFailures.length > 0 && (
            <View
              style={{
                backgroundColor: flagPalette.warn.bg,
                borderRadius: radius.row,
                padding: 14,
                gap: 10,
              }}
            >
              {refreshFailures.map((f) => {
                const msg = describeConnectProblem(f.broker, f.problem);
                return (
                  <View key={f.broker} style={{ gap: 4 }}>
                    <Text variant="secondary" weight="semibold" tone={flagPalette.warn.fg}>
                      {msg.title} Your last saved figures are still shown.
                    </Text>
                    <Text variant="small" weight="regular" tone={flagPalette.warn.fg}>
                      {msg.nextStep}
                    </Text>
                  </View>
                );
              })}
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/(tabs)/brokers')}
                style={({ pressed }) => ({
                  minHeight: 44,
                  alignSelf: 'flex-start',
                  justifyContent: 'center',
                  paddingHorizontal: 14,
                  borderRadius: radius.round,
                  backgroundColor: color.surface,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Text variant="secondary" weight="semibold" tone="ink">
                  Open Brokers to fix
                </Text>
              </Pressable>
            </View>
          )}

          {history.error instanceof NotAvailableError ? (
            <Text variant="secondary" tone="inkMuted">
              The chart isn’t available with your real data yet.
            </Text>
          ) : mode === 'real' && savedTotals.data !== undefined && savedDaysForCurrency < 2 ? (
            <View
              style={{
                backgroundColor: color.surface,
                borderRadius: radius.panel,
                borderWidth: 1,
                borderColor: color.line,
                padding: 16,
                gap: 4,
              }}
            >
              <Text variant="body" weight="semibold">
                The chart starts tomorrow
              </Text>
              <Text variant="secondary" tone="inkMuted">
                One portfolio total is saved on each day you open the app. Once a second day is saved, your chart appears here.
              </Text>
            </View>
          ) : history.isPending ? (
            <Loading />
          ) : !history.data || seriesPoints < 2 ? (
            mode === 'real' && savedDaysForCurrency >= 2 ? (
              <View style={{ gap: space.m }}>
                <SwitchTabs compact options={ranges} value={range} onChange={setRange} accessibilityLabel="Chart time range" />
                <View
                  style={{
                    backgroundColor: color.surface,
                    borderRadius: radius.panel,
                    borderWidth: 1,
                    borderColor: color.line,
                    padding: 16,
                  }}
                >
                  <Text variant="secondary" tone="inkMuted">
                    Fewer than two saved days fall inside {range}. Pick a wider range such as 1M or 1Y to view your chart.
                  </Text>
                </View>
              </View>
            ) : (
              <View
                style={{
                  backgroundColor: color.surface,
                  borderRadius: radius.panel,
                  borderWidth: 1,
                  borderColor: color.line,
                  padding: 16,
                  gap: 4,
                }}
              >
                <Text variant="body" weight="semibold">
                  The chart starts tomorrow
                </Text>
                <Text variant="secondary" tone="inkMuted">
                  One portfolio total is saved on each day you open the app. Once a second day is saved, your chart appears here.
                </Text>
              </View>
            )
          ) : (
            <View style={{ gap: space.l }}>
              <SwitchTabs compact options={ranges} value={range} onChange={setRange} accessibilityLabel="Chart time range" />
              <BarFieldChart series={history.data} range={range} formatDelta={(d) => money(d, p.currency, { sign: true })} />
              {mode === 'real' && chartLeavesOut && (
                <Text variant="small" weight="regular" tone="inkMuted">
                  {chartLeavesOut}
                </Text>
              )}
              {changedDays.length > 0 && (
                <Text variant="small" weight="regular" tone="inkMuted">
                  Holdings or cash were updated on {changedDays.map((d) => dataDate(d.day)).join(', ')}.
                </Text>
              )}
            </View>
          )}

          {p.byBroker.length > 0 && (
            <>
              <SwitchTabs
                options={['byBroker', 'together'] as const}
                value={grouping}
                onChange={setGrouping}
                labels={{ byBroker: 'By broker', together: 'All together' }}
                accessibilityLabel="Portfolio grouping"
              />

              {grouping === 'byBroker' ? (
                <View style={{ gap: space.xl }}>
                  {view.byBrokerSections.map((section) => (
                    <TaxBrokerSection
                      key={section.id}
                      section={section}
                      brokers={brokers}
                      currency={p.currency}
                      stacked={stacked}
                    />
                  ))}
                </View>
              ) : (
                <View style={{ gap: space.l }}>
                  <SplitBar slices={view.byBrokerSections.flatMap((s) => s.brokers.map((b) => b.slice))} />

                  <View
                    style={{
                      backgroundColor: color.surface,
                      borderRadius: radius.panel,
                      borderWidth: 1,
                      borderColor: color.line,
                      padding: 14,
                      gap: 10,
                    }}
                  >
                    {view.byBrokerSections.map((section) => (
                      <View
                        key={section.id}
                        style={{
                          flexDirection: stacked ? 'column' : 'row',
                          justifyContent: 'space-between',
                          alignItems: stacked ? 'flex-start' : 'baseline',
                          gap: 4,
                        }}
                      >
                        <Text variant="secondary" weight="medium">
                          {section.title}
                        </Text>
                        <Text variant="secondary" tone={section.hasAccounts ? 'ink' : 'inkMuted'}>
                          {section.hasAccounts ? moneyOrUnknown(section.subtotalBase, p.currency) : 'None added'}
                        </Text>
                      </View>
                    ))}

                    <View style={{ borderTopWidth: 1, borderTopColor: color.line, paddingTop: 10, gap: 8 }}>
                      {view.byBrokerSections
                        .flatMap((s) => s.brokers)
                        .map((card) => (
                          <BrokerFreshnessLine key={card.slice.broker.id} card={card} />
                        ))}
                    </View>
                  </View>

                  <View style={{ gap: space.m }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
                      <Text variant="title" accessibilityRole="header">
                        All holdings
                      </Text>
                      <Text variant="secondary" tone="inkMuted">
                        {view.allTogether.groups.length}
                      </Text>
                    </View>

                    {view.allTogether.groups.length === 0 ? (
                      <View style={{ backgroundColor: color.surface, borderRadius: radius.row, borderWidth: 1, borderColor: color.line, padding: 16 }}>
                        <Text variant="secondary" tone="inkMuted">
                          No open holdings across your accounts yet.
                        </Text>
                      </View>
                    ) : (
                      view.allTogether.groups.map((g) => (
                        <PositionGroupRow key={g.instrument.id} group={g} brokers={brokers} currency={p.currency} />
                      ))
                    )}

                    <CashCard
                      title="Cash"
                      totalBase={view.allTogether.cashBase}
                      currency={p.currency}
                      lines={view.allTogether.cash}
                      brokers={brokers}
                      stacked={stacked}
                    />
                  </View>
                </View>
              )}
            </>
          )}

          {mode === 'real' && <TaxCard />}

          {tax.data && tax.data.kind !== 'real' && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tax summary"
              onPress={() => router.push('/tax')}
              style={({ pressed }) => ({
                minHeight: 56,
                backgroundColor: color.surface,
                borderRadius: radius.row,
                borderWidth: 1,
                borderColor: color.line,
                padding: 14,
                gap: 8,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <Text variant="body" style={{ flex: 1, minWidth: 140 }}>
                  Tax {tax.data.year}, so far
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Text variant="body">{money(tax.data.totals.tax + tax.data.totals.dividendTaxDue, p.currency, { decimals: 0 })}</Text>
                  <Icon name="chevron-right" size={18} tint={color.inkMuted} />
                </View>
              </View>
              <Text variant="small" weight="regular" tone="inkMuted">
                {tax.data.countries
                  .filter((c) => c.trades > 0)
                  .map((c) => `${c.country} ${money(c.net, p.currency, { sign: true, decimals: 0 })}`)
                  .join(' · ')}
                {tax.data.cass.reached >= 0
                  ? ` · CASS ${money(tax.data.cass.tiers[tax.data.cass.reached].contribution, p.currency, { decimals: 0 })}`
                  : ''}
              </Text>
              <Text variant="small" weight="regular" tone="inkMuted">
                XTB isn’t included.
              </Text>
            </Pressable>
          )}
        </>
      )}
      <PracticeLink />
    </ScrollView>
  );
}

function TaxBrokerSection({
  section,
  brokers,
  currency,
  stacked,
}: {
  section: OverviewTaxSection;
  brokers: Map<BrokerId, Broker>;
  currency: Currency;
  stacked: boolean;
}) {
  return (
    <View style={{ gap: space.m }}>
      <View
        style={{
          flexDirection: stacked ? 'column' : 'row',
          justifyContent: 'space-between',
          alignItems: stacked ? 'flex-start' : 'baseline',
          gap: 6,
        }}
      >
        <View style={{ gap: 2, flexShrink: 1 }}>
          <Text variant="title" accessibilityRole="header">
            {section.title}
          </Text>
          <Text variant="small" weight="regular" tone="inkMuted">
            {section.subtitle}
          </Text>
        </View>
        {section.hasAccounts && (
          <Text
            variant="title"
            accessibilityLabel={`${section.title} subtotal ${moneyOrUnknown(section.subtotalBase, currency)}`}
          >
            {moneyOrUnknown(section.subtotalBase, currency)}
          </Text>
        )}
      </View>

      {!section.hasAccounts ? (
        <View
          style={{
            backgroundColor: color.surface,
            borderRadius: radius.panel,
            borderWidth: 1,
            borderColor: color.line,
            padding: 16,
            gap: 10,
          }}
        >
          <Text variant="secondary" tone="inkMuted">
            {section.taxedHere
              ? 'No local broker account added yet.'
              : 'No foreign broker account added yet.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(tabs)/brokers')}
            style={({ pressed }) => ({
              minHeight: 44,
              alignSelf: 'flex-start',
              justifyContent: 'center',
              paddingHorizontal: 14,
              borderRadius: radius.round,
              backgroundColor: color.sunken,
              borderWidth: 1,
              borderColor: color.line,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Text variant="secondary" weight="medium" tone="accent">
              Add in Brokers
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={{ gap: space.l }}>
          {section.brokers.map((card) => (
            <BrokerOverviewBlock key={card.slice.broker.id} card={card} brokers={brokers} currency={currency} stacked={stacked} />
          ))}
        </View>
      )}
    </View>
  );
}

function BrokerOverviewBlock({
  card,
  brokers,
  currency,
  stacked,
}: {
  card: OverviewBrokerCard;
  brokers: Map<BrokerId, Broker>;
  currency: Currency;
  stacked: boolean;
}) {
  const { broker, asOf, source } = card.slice;
  const dateText = source === 'sample' ? `Sample · ${dataDate(asOf)}` : `Data from ${dataDate(asOf)}`;

  return (
    <View style={{ gap: space.s }}>
      <View
        style={{
          backgroundColor: color.surface,
          borderRadius: radius.panel,
          borderWidth: 1,
          borderColor: card.stale ? flagPalette.warn.dot : color.line,
          padding: 14,
          gap: 10,
        }}
      >
        <View
          style={{
            flexDirection: stacked ? 'column' : 'row',
            justifyContent: 'space-between',
            alignItems: stacked ? 'flex-start' : 'center',
            gap: 10,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: stacked ? 0 : 1, alignSelf: stacked ? 'stretch' : 'auto' }}>
            <BrokerDisc broker={broker} size={32} />
            <View style={{ flex: stacked ? 1 : undefined, flexShrink: 1, gap: 2 }}>
              <Text variant="body" weight="semibold">
                {broker.name}
              </Text>
              <Text variant="small" weight="regular" tone="inkMuted">
                {dateText}
              </Text>
            </View>
          </View>
          <Text variant="body" weight="semibold" style={{ paddingLeft: stacked ? 42 : 0 }}>
            {moneyOrUnknown(card.valueBase, currency)}
          </Text>
        </View>

        {card.stale && (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              source === 'typed'
                ? router.push({ pathname: '/account/[broker]', params: { broker: broker.id } })
                : router.push('/(tabs)/brokers')
            }
            style={({ pressed }) => ({
              minHeight: 44,
              backgroundColor: flagPalette.warn.bg,
              borderRadius: radius.control,
              paddingHorizontal: 12,
              paddingVertical: 10,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <View style={{ flex: 1 }}>
              <Text variant="small" weight="semibold" tone={flagPalette.warn.fg}>
                Data is {card.daysOld} days old
              </Text>
              <Text variant="small" weight="regular" tone={flagPalette.warn.fg}>
                {source === 'typed' ? 'Tap to review and update your typed holdings.' : 'Tap to update this broker in Brokers.'}
              </Text>
            </View>
            <Icon name="chevron-right" size={16} tint={flagPalette.warn.fg} />
          </Pressable>
        )}

        {card.leftOut > 0 && (
          <Text variant="small" weight="regular" tone="loss">
            {card.leftOut === 1
              ? '1 holding without a known value isn’t in this subtotal.'
              : `${card.leftOut} holdings without a known value aren’t in this subtotal.`}
          </Text>
        )}
      </View>

      {card.groups.map((g) => (
        <PositionGroupRow
          key={`${broker.id}:${g.instrument.id}`}
          group={g}
          brokers={brokers}
          currency={currency}
          hideSingleBrokerDisc
        />
      ))}

      {card.cash.length > 0 && (
        <CashCard
          title={`${broker.shortName} cash`}
          totalBase={card.cashBase}
          currency={currency}
          lines={card.cash}
          brokers={brokers}
          stacked={stacked}
          hideBrokerName
        />
      )}
    </View>
  );
}

function BrokerFreshnessLine({ card }: { card: OverviewBrokerCard }) {
  const { broker, asOf, source } = card.slice;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <BrokerDisc broker={broker} size={20} />
        <Text variant="secondary">{broker.shortName}</Text>
      </View>
      {card.stale ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/(tabs)/brokers')}
          style={{
            minHeight: 44,
            justifyContent: 'center',
            backgroundColor: flagPalette.warn.bg,
            borderRadius: radius.round,
            paddingHorizontal: 10,
            paddingVertical: 4,
          }}
        >
          <Text variant="small" tone={flagPalette.warn.fg}>
            {dataDate(asOf)} · {card.daysOld} days old (update)
          </Text>
        </Pressable>
      ) : (
        <Text variant="small" weight="regular" tone="inkMuted">
          {source === 'sample' ? `Sample · ${dataDate(asOf)}` : `Data from ${dataDate(asOf)}`}
        </Text>
      )}
    </View>
  );
}

function CashCard({
  title,
  totalBase,
  currency,
  lines,
  brokers,
  stacked,
  hideBrokerName = false,
}: {
  title: string;
  totalBase: number | null;
  currency: Currency;
  lines: { brokerId: BrokerId; amount: number; currency: string; valueBase: number | null }[];
  brokers: Map<BrokerId, Broker>;
  stacked: boolean;
  hideBrokerName?: boolean;
}) {
  if (lines.length === 0) return null;
  return (
    <View style={{ backgroundColor: color.surface, borderRadius: radius.row, borderWidth: 1, borderColor: color.line, padding: 14, gap: 10 }}>
      <View
        style={{
          flexDirection: stacked ? 'column' : 'row',
          justifyContent: 'space-between',
          alignItems: stacked ? 'flex-start' : 'baseline',
          gap: 4,
        }}
      >
        <Text variant="body">{title}</Text>
        <Text variant="body">{moneyOrUnknown(totalBase, currency)}</Text>
      </View>
      {lines.map((c) => {
        const b = brokers.get(c.brokerId);
        return (
          <View
            key={`${c.brokerId}:${c.currency}`}
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              {b && <BrokerDisc broker={b} size={20} />}
              <Text variant="secondary">{hideBrokerName || !b ? c.currency : `${b.shortName} (${c.currency})`}</Text>
            </View>
            <Text variant="secondary" tone="inkMuted">
              {money(c.amount, c.currency)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function LeftOutRow({ item, first }: { item: LeftOutItem; first: boolean }) {
  const code = useStockCode(item.kind === 'holding' ? [item.holding] : []);
  if (item.kind === 'cash') {
    return (
      <View
        style={{
          paddingVertical: 10,
          borderTopWidth: first ? 0 : 1,
          borderTopColor: color.line,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <BrokerDisc broker={item.broker} size={22} />
          <Text variant="secondary" weight="medium">
            {item.broker.shortName} cash ({money(item.amount, item.currency)})
          </Text>
        </View>
        <Text variant="small" tone="loss">
          No exchange rate
        </Text>
      </View>
    );
  }

  const h = item.holding;
  const qtyText = h.option
    ? `${h.quantity < 0 ? 'Short' : 'Long'} ${Math.abs(h.quantity)} × ${optionLabel(h.option, h.option.currency)}`
    : quantity(Math.abs(h.quantity), h.unitLabel);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.instrument.name} at ${item.broker.name}, ${qtyText}, ${missingValue([h])}`}
      onPress={() => router.push(code ? { pathname: '/stock/[code]', params: { code } } : { pathname: '/instrument/[id]', params: { id: item.instrument.id } })}
      style={({ pressed }) => ({
        minHeight: 48,
        paddingVertical: 10,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: color.line,
        gap: 4,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <BrokerDisc broker={item.broker} size={22} />
        <Text variant="secondary" weight="medium" style={{ flex: 1 }}>
          {item.instrument.name}
        </Text>
        <Text variant="small" tone="loss">
          {missingValue([h])}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, paddingLeft: 30 }}>
        <Text variant="small" tone="inkMuted">
          {item.broker.shortName} · {qtyText}
        </Text>
        <FormPill form={h.form} via={h.via} />
      </View>
    </Pressable>
  );
}
