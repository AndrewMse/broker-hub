import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useTaxYear } from '@/api/queries';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { color, radius, space } from '@/theme/tokens';
import { useRomanianYear, useTaxRecords } from './hooks';
import { cassHeadline, describeGap, hasForeignFigures, leftOutLines, splitGaps, taxHeadline, xtbNote } from './presentation';

/** Overview's tax card for your own accounts, always for the current year. */
export function TaxCard() {
  const year = useRomanianYear();
  const result = useTaxYear(year);
  const records = useTaxRecords();
  // A year held on screen from before New Year is not this year's answer
  const t = result.data?.kind === 'real' && result.data.year === year ? result.data : undefined;
  const something = !records.data || hasForeignFigures(records.data.all.accounts, records.data.all.trades, records.data.inputs);

  let value = '';
  let lines: string[] = [];
  if (result.isError || records.isError) lines = ['The estimate couldn’t be worked out. Open Tax to try again.'];
  else if (!t || !records.data) lines = ['Working it out…'];
  else if (!t.known) lines = [`There are no tax rules for ${year} here.`];
  else if (!something) lines = ['Nothing to estimate yet. Add an Interactive Brokers or eToro account, or a statement.'];
  else {
    const tax = taxHeadline(t);
    const { toCheck } = splitGaps(t);
    value = tax.value;
    lines = [
      tax.note,
      `CASS: ${cassHeadline(t).value}`,
      ...leftOutLines(t).slice(0, 1),
      ...toCheck.slice(0, 2).map(describeGap),
      ...(toCheck.length > 2 ? [`And ${toCheck.length - 2} more to check.`] : []),
    ];
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[`Tax ${year}`, value, ...lines, xtbNote].filter(Boolean).join('. ')}
      onPress={() => router.push('/tax')}
      style={({ pressed }) => ({
        minHeight: 56,
        backgroundColor: color.surface,
        borderRadius: radius.row,
        borderWidth: 1,
        borderColor: color.line,
        padding: 14,
        gap: space.s,
        opacity: pressed ? 0.7 : 1,
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
        <Text variant="body" style={{ flex: 1 }}>
          Tax {year}, estimate
        </Text>
        <Icon name="chevron-right" size={18} tint={color.inkMuted} />
      </View>
      {!!value && <Text variant="title">{value}</Text>}
      {lines.map((line) => (
        <Text key={line} variant="small" weight="regular" tone="inkMuted">
          {line}
        </Text>
      ))}
      <Text variant="small" weight="regular" tone="inkMuted">
        {xtbNote}
      </Text>
    </Pressable>
  );
}
