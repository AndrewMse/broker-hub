import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDataMode } from '@/api/mode';
import { useBookAccounts, useExposure } from '@/api/queries';
import type { Currency, StockExposure } from '@/api/types';
import { brokerInfo } from '@/brokers/info';
import { InstrumentAvatar } from '@/components/Avatar';
import { breakdownIsKnown } from '@/components/exposure-breakdown';
import { FlagBox } from '@/components/Flag';
import { ScreenHeader } from '@/components/ScreenHeader';
import { Section } from '@/components/Section';
import { PortfolioSegments } from '@/components/PortfolioSegments';
import { ShareBar } from '@/components/ShareBar';
import { Stat, StatGrid } from '@/components/Stat';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { WhatIf } from '@/components/whatif/WhatIf';
import { compactMoney, dataDate, money, moneyOrUnknown, unknown } from '@/lib/format';
import { color, formPalette, radius, space } from '@/theme/tokens';

type Breakdown = 'sector' | 'country' | 'currency';

export default function ExposureScreen() {
  const insets = useSafeAreaInsets();
  const exposure = useExposure();
  const accounts = useBookAccounts();
  const real = useDataMode() === 'real';
  const [breakdown, setBreakdown] = useState<Breakdown>('sector');
  const e = exposure.data;

  const buckets = e ? { sector: e.bySector, country: e.byCountry, currency: e.byCurrency }[breakdown] : [];
  const incomplete = real && Boolean(e?.leftOut);
  const breakdownUnknown = real && !breakdownIsKnown(e?.equity ?? null, e?.leftOut ?? 0, buckets);
  const hasOptions = accounts.data?.some((a) => a.holdings.some((h) => h.form === 'option' && h.qty !== 0));
  const optionsTotal = (real && (incomplete || !accounts.data)) || e?.stocks.some((x) => x.options === null)
    ? null
    : (e?.stocks.reduce((s, x) => s + x.options!, 0) ?? 0);
  const fundsTotal = e ? e.stocks.reduce((s, x) => s + x.funds, 0) + e.otherEquity : 0;

  return (
    <ScrollView
      contentContainerStyle={{ paddingTop: insets.top + 8, paddingHorizontal: space.gutter, paddingBottom: 32, gap: space.xl }}
      refreshControl={<RefreshControl refreshing={exposure.isRefetching} onRefresh={() => exposure.refetch()} tintColor={color.accent} />}
    >
      <ScreenHeader title="Exposure" />
      {exposure.isPending && <Loading />}
      {exposure.isError && <LoadError what="your exposure" error={exposure.error} onRetry={() => exposure.refetch()} />}

      {e && (
        <>
          <View style={{ gap: 2, marginTop: -8 }}>
            <Text variant="hero" numberOfLines={1} adjustsFontSizeToFit>
              {moneyOrUnknown(real && incomplete && e.equity === 0 ? null : e.equity, e.currency, { decimals: 0 })}
            </Text>
            <Text variant="secondary" tone="inkMuted">
              {real ? (incomplete ? 'Stock exposure we can work out.' : 'Stock exposure.') : 'Stock exposure, delta-adjusted.'}
              {!incomplete && !hasOptions && e.equity !== null && e.netLiquidation
                ? ` ${Math.round((e.equity / e.netLiquidation) * 100)}% of your ${compactMoney(e.netLiquidation, e.currency)} portfolio.`
                : ''}
            </Text>
            {e.leftOut > 0 && (
              <Text variant="secondary" tone="loss">
                {e.leftOut === 1 ? '1 holding isn’t counted' : `${e.leftOut} holdings aren’t counted`}: there isn’t enough information about {e.leftOut === 1 ? 'it' : 'them'}.
              </Text>
            )}
            {real && e.netLiquidation === null && e.equity !== null && (
              <Text variant="secondary" tone="inkMuted">
                Shares of your whole portfolio aren’t shown, because part of its total isn’t known: something has no price or no exchange rate.
              </Text>
            )}
          </View>

          <StatGrid>
            <Stat label="If the S&P 500 drops 1%" value={moneyOrUnknown(e.spxDown1, e.currency, { decimals: 0 })} tone={e.spxDown1 === null ? 'ink' : 'loss'} note={real ? undefined : "Using each stock's beta"} />
            <Stat label={real ? "Sensitivity to the market (beta)" : "Beta-weighted"} value={e.betaWeighted === null ? unknown : compactMoney(e.betaWeighted, e.currency)} note={real ? undefined : "In S&P 500 dollars"} />
            <Stat label={real ? "Effect of options" : "Options adjust"} value={optionsTotal === null ? unknown : compactMoney(optionsTotal, e.currency)} note={real ? undefined : "Short calls cut, short puts add"} />
            <Stat label="Through funds" value={compactMoney(fundsTotal, e.currency)} note={real ? undefined : "ETFs and index CFDs, looked through"} />
          </StatGrid>

          {(!real || (!incomplete && !hasOptions)) && e.alerts.length > 0 && (
            <View style={{ gap: 8 }}>
              {e.alerts.map((a) => {
                const s = e.stocks.find((x) => x.instrument.name === a.label);
                const before = s && e.netLiquidation ? s.gross / e.netLiquidation : 0;
                return (
                  <FlagBox
                    key={a.label}
                    flag={{
                      kind: 'uncovered',
                      severity: 'high',
                      title:
                        a.basis === 'portfolio'
                          ? `${a.label} is ${(a.share * 100).toFixed(1)}% of your portfolio`
                          : `${a.label} is ${(a.share * 100).toFixed(0)}% of your stock exposure`,
                      detail:
                        a.basis === 'portfolio'
                          ? `Your limit is ${a.limit * 100}%.${s && (s.options ?? 0) < 0 ? ` Short calls already bring it down from ${(before * 100).toFixed(1)}%.` : ''}`
                          : `Your limit for one sector is ${a.limit * 100}%.`,
                    }}
                  />
                );
              })}
            </View>
          )}

          {real && <WhatIf />}

          <Section title="Stocks" aside={`Limit ${e.limits.stock * 100}% each`} bare>
            <View style={{ gap: space.m }}>
              {real && e.stocks.length === 0 && <Text variant="secondary" tone="inkMuted">No stock exposure to show.</Text>}
              {e.stocks.map((s) => (
                <StockRow key={s.instrument.id} s={s} currency={e.currency} limit={e.limits.stock} real={real} incomplete={incomplete} />
              ))}
            </View>
          </Section>

          <View style={{ gap: space.m }}>
            <Text variant="title" accessibilityRole="header">
              Breakdown
            </Text>
            <PortfolioSegments options={['sector', 'country', 'currency'] as const} value={breakdown} onChange={setBreakdown} labels={{ sector: 'Sector', country: 'Country', currency: 'Currency' }} />
            <View style={{ backgroundColor: color.surface, borderRadius: radius.panel, borderWidth: 1, borderColor: color.line, paddingHorizontal: 16, paddingVertical: 8 }}>
              {real && buckets.length === 0 && <ShareBar label="Unknown" value={unknown} share={null} />}
              {real && incomplete && buckets.length > 0 && !buckets.some((b) => b.label.toLowerCase() === 'unknown') &&
                <ShareBar label="Holdings left out" value={unknown} share={null} />}
              {buckets.map((b) => (
                <ShareBar
                  key={b.label}
                  label={b.label}
                  value={compactMoney(b.value, e.currency)}
                  share={breakdownUnknown ? null : b.share}
                  limit={breakdown === 'sector' ? e.limits.sector : undefined}
                />
              ))}
            </View>
            <Text variant="small" weight="regular" tone="inkMuted">
              {real
                ? (breakdownUnknown ? 'Percentages are unknown for this breakdown.' : 'Share of your stock exposure.')
                : `Shares of your stock exposure. Not counted: ${money(e.nonEquity, e.currency, { decimals: 0 })} in crypto, commodities and bonds.`}
            </Text>
          </View>

          {real && (
            <Section title="Broker data">
              {e.brokers.map((b) => (
                <View key={b.brokerId} style={{ paddingVertical: 10, gap: 3 }}>
                  <Text variant="body">{brokerInfo[b.brokerId].name}</Text>
                  <Text variant="secondary" tone="inkMuted">
                    {b.asOf ? dataDate(b.asOf) : 'Date unknown'}
                    {b.asOf && exposure.dataUpdatedAt - Date.parse(b.asOf) > 30 * 86_400_000 ? ' · over 30 days old' : ''}
                    {b.leftOut > 0 ? ` · ${b.leftOut} left out` : ''}
                  </Text>
                </View>
              ))}
              {!e.brokers.length && <Text variant="secondary" tone="inkMuted">No broker data yet.</Text>}
            </Section>
          )}
        </>
      )}
    </ScrollView>
  );
}

const parts = [
  { key: 'shares', label: 'Shares', tone: formPalette.share.fg },
  { key: 'cfd', label: 'CFD', tone: formPalette.cfd.fg },
  { key: 'funds', label: 'Funds', tone: formPalette.etf.fg },
  { key: 'options', label: 'Options', tone: formPalette.option.fg },
] as const;

function StockRow({ s, currency, limit, real, incomplete }: { s: StockExposure; currency: Currency; limit: number; real: boolean; incomplete: boolean }) {
  // Large text needs the whole width for the name
  const stacked = useWindowDimensions().fontScale >= 1.35;
  const share = incomplete ? null : s.share;
  const over = share !== null && share > limit;
  const positive = parts.map((p) => ({ ...p, v: Math.max(0, s[p.key] ?? 0) }));
  const posSum = positive.reduce((a, p) => a + p.v, 0) || 1;
  const cut = Math.max(0, -(s.options ?? 0));

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(s.code ? { pathname: '/stock/[code]', params: { code: s.code } } : { pathname: '/instrument/[id]', params: { id: s.instrument.id } })}
      style={({ pressed }) => ({ backgroundColor: color.surface, borderRadius: radius.row, borderWidth: 1, borderColor: color.line, padding: 14, gap: 12, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={{ flexDirection: stacked ? 'column' : 'row', alignItems: stacked ? 'stretch' : 'center', gap: 12 }}>
        <InstrumentAvatar instrument={s.instrument} />
        <View style={{ flex: stacked ? undefined : 1, gap: 2 }}>
          <Text variant="body" numberOfLines={stacked ? undefined : 1}>
            {s.instrument.name}
          </Text>
          <Text variant="small" weight="regular" tone="inkMuted">
            {s.sector.toLowerCase() === 'unknown' ? 'Sector unknown' : s.sector} · beta {s.beta === null ? 'unknown' : s.beta.toFixed(2)}
          </Text>
          {real && <Text variant="small" weight="regular" tone="inkMuted">{s.country.toLowerCase() === 'unknown' ? 'Country unknown' : s.country} · {s.instrument.currency || 'Currency unknown'}</Text>}
        </View>
        <View style={{ alignItems: stacked ? 'flex-start' : 'flex-end', gap: 2 }}>
          <Text variant="body">{moneyOrUnknown(s.total, currency, { decimals: 0 })}</Text>
          <Text variant="small" tone={over ? 'loss' : 'inkMuted'}>
            {share === null ? unknown : `${(share * 100).toFixed(1)}%`}
          </Text>
        </View>
      </View>

      {/* Holdings as a stacked bar; the faded tail is the part short calls offset */}
      <View style={{ flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', backgroundColor: color.sunken }}>
        {positive.map((p) => (p.v > 0 ? <View key={p.key} style={{ flex: p.v / posSum, backgroundColor: p.tone, opacity: 0.85 }} /> : null))}
        {cut > 0 && (
          <View style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: `${Math.min(100, (cut / posSum) * 100)}%`, backgroundColor: color.surface, opacity: 0.7 }} />
        )}
      </View>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 }}>
        {parts.map((p) =>
          (s[p.key] === null && real) || Math.abs(s[p.key] ?? 0) >= 1 ? (
            <View key={p.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <View style={{ width: 7, height: 7, borderRadius: 2, backgroundColor: p.tone }} />
              <Text variant="small" weight="regular" tone="inkMuted">
                {p.label} {s[p.key] === null ? unknown : compactMoney(s[p.key]!, currency)}
              </Text>
            </View>
          ) : null,
        )}
      </View>
      {s.viaFunds.length > 0 && (
        <Text variant="small" weight="regular" tone="inkMuted">
          Via {s.viaFunds.map((f) => `${f.symbol} ${compactMoney(f.value, currency)}`).join(', ')}
        </Text>
      )}
    </Pressable>
  );
}
