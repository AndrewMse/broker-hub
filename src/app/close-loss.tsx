import { useQuery } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dataSwitch } from '@/api/client';
import { useDataMode } from '@/api/mode';
import { useBookAccounts } from '@/api/queries';
import type { CountryRule } from '@/api/types';
import { standInSwitch } from '@/book/current';
import { pickAmounts, suggestedEntries } from '@/components/close-loss/amount';
import { Action, Comparison, countryName, Exclusions, lei, Position } from '@/components/close-loss/Details';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { useSettings } from '@/state/settings';
import { tax } from '@/tax/app';
import type { CloseLoss } from '@/tax/close-loss';
import { space } from '@/theme/tokens';

export default function CloseLossScreen() {
  const mode = useDataMode();
  const accounts = useBookAccounts();
  const { countryRule } = useSettings();
  const { bottom } = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const invented = standInSwitch.on();

  return (
    <>
      <Stack.Screen options={{ title: 'Close a loss' }} />
      <ScrollView key={fontScale} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{
        paddingHorizontal: space.gutter, paddingTop: space.s, paddingBottom: bottom + space.xl, gap: space.l,
      }}>
        <Text variant="title" accessibilityRole="header">What if you close a loss before year-end?</Text>
        <Text>XTB isn’t included.</Text>
        {mode === 'finding' && <Loading />}
        {mode === 'failed' && <LoadError what="your accounts" onRetry={() => { void dataSwitch.refresh().catch(() => {}); }} />}
        {mode === 'sample' && <Text>This screen works with your own accounts. Add an Interactive Brokers or eToro account to see estimates.</Text>}
        {mode === 'real' && (accounts.isPending ? <Loading /> : accounts.isError ? (
          <LoadError what="your accounts" onRetry={() => accounts.refetch()} />
        ) : accounts.data.some((account) => account.broker !== 'xtb') ? (
          <Estimate key={`${countryRule}:${invented}`} rule={countryRule} invented={invented} />
        ) : <Text>Add an Interactive Brokers or eToro account to see estimates.</Text>)}
      </ScrollView>
    </>
  );
}

function Estimate({ rule, invented }: { rule: CountryRule; invented: boolean }) {
  const query = useQuery({
    queryKey: ['real', 'closeLoss', invented, rule],
    queryFn: () => tax.closeLoss(rule),
  });

  return (
    <>
      {invented && <Text weight="semibold">Invented accounts</Text>}
      {query.isPending && <Loading />}
      {query.isError && <LoadError what="the estimate" onRetry={() => query.refetch()} />}
      {query.data === null && <Text>Tax rules for this year aren’t available yet.</Text>}
      {query.data && <Picks key={query.data.year} base={query.data} refreshedAt={query.dataUpdatedAt} rule={rule} invented={invented} />}
    </>
  );
}

function Picks({ rule, invented, base, refreshedAt }: { rule: CountryRule; invented: boolean; base: CloseLoss; refreshedAt: number }) {
  const [entries, setEntries] = useState<Record<string, string>>({});
  const { picks, errors } = pickAmounts(base.positions, entries);
  const invalid = Object.keys(errors).length > 0;
  const hasPicks = Object.keys(picks).length > 0;
  const scenario = useQuery({
    queryKey: ['real', 'closeLoss', invented, rule, base.year, refreshedAt, picks],
    queryFn: () => tax.closeLoss(rule, picks),
    enabled: hasPicks && !invalid,
  });
  const updated = scenario.data;
  const matches = updated?.year === base.year && Object.entries(picks).every(([key, amount]) => updated.picks[key] === amount);
  const result = matches ? updated : base;
  const status = invalid ? <Text>Fix the amounts below to update the estimate.</Text> : hasPicks && (
    scenario.isError ? <LoadError what="the updated estimate" onRetry={() => scenario.refetch()} />
      : scenario.isPending || scenario.isFetching ? <Text>Updating the estimate…</Text>
      : result === base ? <Text>The available positions changed. Clear your picks to start again.</Text>
      : undefined
  );
  const suggested = suggestedEntries(base.positions, base.toZero);
  const someUnknown = base.excluded.some(({ reason }) => !['tooLate', 'crypto', 'notALoss', 'savesNothing'].includes(reason));
  const tooLate = base.excluded.some(({ reason }) => reason === 'tooLate');
  const hasMatchingGain = base.positions.some((p) => base.gains.some((g) => g.country === p.country));

  return (
    <>
      <Text>A loss only reduces gains from the same country in the same year.</Text>
      {base.gains.length > 0 && (
        <View style={{ gap: space.xs }}>
          <Text weight="semibold">Gains this year that a loss could reduce</Text>
          {base.gains.map(({ country, net }) => <Text key={country}>{countryName(country)}: {lei(net)}</Text>)}
        </View>
      )}
      {!base.positions.length && (
        <Text>{tooLate ? 'The last day that counts has passed for the losses we could check.'
          : someUnknown ? 'There are no losses available to pick from the figures we have.'
          : base.excluded.length ? 'There’s no loss to close that would lower your tax. See what was left out below.'
          : 'There are no losing positions to pick.'}</Text>
      )}
      <Text variant="secondary" tone="inkMuted">
        Whether the company’s country or the broker’s counts isn’t settled. Your choice is in Tax.
      </Text>
      {base.positions.length > 0 && !hasMatchingGain && <Text>There’s no known gain this year in the same countries as these losses.</Text>}
      {base.excluded.some(({ reason }) => reason === 'unknownPrice') && <Text>Some prices are unknown. See what was left out below.</Text>}
      <Comparison result={hasPicks && !invalid ? result : base} status={status || undefined} />
      {Object.keys(suggested).length > 0 && (
        <View style={{ gap: space.s }}>
          <Action label="Pick enough to bring the gain to zero" onPress={() => setEntries(suggested)} />
          <Text>The picks may leave some gain if there aren’t enough losses in the same country.</Text>
        </View>
      )}
      {Object.values(entries).some(Boolean) && <Action label="Clear all picks" onPress={() => setEntries({})} />}
      {base.positions.map((position) => (
        <Position key={position.key} position={position} entry={entries[position.key] ?? ''} error={errors[position.key]}
          onChange={(entry) => setEntries((previous) => ({ ...previous, [position.key]: entry }))} />
      ))}
      <Exclusions items={base.excluded} />
      <View style={{ gap: space.s }}>
        <Text>Figures are estimates at today’s prices and rates, before your broker’s fees.</Text>
        <Text>This app never places an order. Close the position at your broker.</Text>
      </View>
    </>
  );
}
