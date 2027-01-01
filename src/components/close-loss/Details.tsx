import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import type { ReactNode } from 'react';
import { Panel, Section } from '@/components/Section';
import { Text } from '@/components/Text';
import { number, shortDate } from '@/lib/format';
import type { CloseLoss, Excluded, LosingPosition, Outcome } from '@/tax/close-loss';
import { color, radius, space, type } from '@/theme/tokens';

export const lei = (amount: number) => `${number(amount)} lei`;
const brokers = { ibkr: 'Interactive Brokers', etoro: 'eToro', xtb: 'XTB' };
const regions = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['en'], { type: 'region' }) : undefined;
const countryLabels: Record<string, string> = {
  US: 'United States', GB: 'United Kingdom', IE: 'Ireland', CY: 'Cyprus', RO: 'Romania',
};

export function countryName(code: string) {
  return /^[A-Z]{2}$/.test(code) ? regions?.of(code) ?? countryLabels[code] ?? code : code;
}

export function Action({ label, accessibilityLabel, onPress }: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && { opacity: 0.7 }]}>
      <Text weight="semibold" align="center">{label}</Text>
    </Pressable>
  );
}

const reasons: Record<Excluded, string> = {
  unknownPrice: 'The price is unknown. Try again when a price is available.',
  unknownCost: 'The purchase cost is unknown. Check the purchase details in your account.',
  noRate: 'The exchange rate is unknown. You can enter it in Tax.',
  unknownCountry: 'The country is unknown. You can enter it in Tax.',
  unknownKind: 'The type of investment is unknown. You can enter it in Tax.',
  crypto: 'A crypto loss cannot reduce the gains shown here.',
  tooLate: 'The last day to close this position for this tax year has passed.',
  unknownFigures: 'Some gains or losses are unknown. Check this year’s figures in Tax.',
};

export function Exclusions({ items }: { items: CloseLoss['excluded'] }) {
  if (!items.length) return null;
  return (
    <Section title="Left out">
      {items.map((item) => (
        <View key={item.key} style={styles.detail}>
          <Text weight="semibold">{item.name} · {brokers[item.broker]}</Text>
          <Text>{reasons[item.reason]}</Text>
        </View>
      ))}
    </Section>
  );
}

export function Position({ position, entry, error, onChange }: {
  position: LosingPosition;
  entry: string;
  error?: string;
  onChange: (entry: string) => void;
}) {
  const held = Math.abs(position.qty);
  const all = held >= 1 ? Math.floor(held) : held;
  return (
    <Panel style={styles.panel}>
      <Text variant="title" accessibilityRole="header">{position.name}</Text>
      <Text>{brokers[position.broker]} · {countryName(position.country)}</Text>
      <Text>{String(held)} held{position.qty < 0 ? ' (sold short)' : ''} · {lei(position.loss)} loss if you close it all</Text>
      <Text>Last day that counts: {shortDate(position.lastDay, true)}</Text>
      {position.uncoversCalls && <Text weight="semibold" tone="loss">Buy back the calls you sold first.</Text>}
      <Text weight="semibold">Amount to close</Text>
      <TextInput accessibilityLabel={`Amount to close for ${position.name}, ${brokers[position.broker]}`}
        inputMode="decimal" value={entry} onChangeText={onChange} placeholder="None"
        placeholderTextColor={color.inkMuted} style={styles.input} />
      {error && <Text accessibilityLiveRegion="polite" tone="loss">{error}</Text>}
      <Action label={all === held ? 'Pick all' : `Pick ${all} whole units`}
        accessibilityLabel={all === held ? `Pick all of ${position.name} at ${brokers[position.broker]}` : `Pick ${all} whole units of ${position.name}`}
        onPress={() => onChange(String(all))} />
    </Panel>
  );
}

function cass(outcome: Outcome) {
  if (outcome.certainty === 'unknown') return 'Unknown';
  if (outcome.certainty === 'atLeast') return `At least ${lei(outcome.cass)}`;
  return lei(outcome.cass);
}

export function Comparison({ result, status }: { result: CloseLoss; status?: ReactNode }) {
  const { before, after, saved, delay, unusedLoss } = result;
  const taxSavingsKnown = before.certainty !== 'unknown' && after.certainty !== 'unknown';
  const cassSavingsKnown = before.certainty === 'estimate' && after.certainty === 'estimate';
  return (
    <Section title={`${result.year} tax estimate`}>
      <View style={styles.detail} accessibilityLiveRegion="polite">
        <Text variant="title">Tax</Text>
        <Text>Before: {before.certainty === 'unknown' ? 'Unknown' : lei(before.taxDue)}</Text>
        {status ?? <>
          <Text>After: {after.certainty === 'unknown' ? 'Unknown' : lei(after.taxDue)}</Text>
          <Text weight="semibold">Tax saved this year: {taxSavingsKnown ? lei(saved.tax) : 'Unknown'}</Text>
        </>}
      </View>
      <View style={[styles.detail, { borderTopWidth: 1, borderTopColor: color.line }]}>
        <Text variant="title">Health contribution (CASS)</Text>
        <Text>XTB isn’t included.</Text>
        <Text>Before: {cass(before)}</Text>
        {!status && <>
          <Text>After: {cass(after)}</Text>
          <Text weight="semibold">CASS saved: {cassSavingsKnown ? lei(saved.cass) : 'Unknown'}</Text>
        </>}
      </View>
      {!status && (delay > 0 || unusedLoss > 0) && (
        <View style={[styles.detail, { borderTopWidth: 1, borderTopColor: color.line }]}>
          {delay > 0 && <Text>Buying the same thing back only puts off {lei(delay)} in tax. You may pay it when you sell again.</Text>}
          {unusedLoss > 0 && <Text>{lei(unusedLoss)} of the loss is beyond this year’s gains. It carries to later years only if you declare it.</Text>}
        </View>
      )}
    </Section>
  );
}

const styles = StyleSheet.create({
  action: { minHeight: 44, justifyContent: 'center', padding: space.m, backgroundColor: color.accentSoft, borderRadius: radius.control },
  detail: { gap: space.xs, paddingVertical: space.m },
  panel: { gap: space.s, paddingVertical: space.l },
  input: { ...type.body, minHeight: 48, color: color.ink, backgroundColor: color.sunken, borderRadius: radius.control, padding: space.m },
});
