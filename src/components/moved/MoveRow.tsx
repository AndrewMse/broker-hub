import { useWindowDimensions, View } from 'react-native';
import { Text } from '@/components/Text';
import { brokerInfo } from '@/brokers/info';
import { money, percent } from '@/lib/format';
import type { Row } from '@/moved/types';
import { color } from '@/theme/tokens';

export const toneOf = (amount: number) => (amount > 0 ? 'gain' : amount < 0 ? 'loss' : 'ink');
export const brokerNames = (ids: Row['brokers']) => ids.map((id) => brokerInfo[id].shortName).join(', ');

const priceLine = (row: Row) => (row.change === null ? 'price change not known as one figure' : `price ${percent(row.change)}`);

/** One stock: what it added or took. `brief` leaves out the brokers and the price, for the card. */
export function MoveRow({ row, currency, brief, first }: { row: Row; currency: string; brief?: boolean; first: boolean }) {
  const stacked = useWindowDimensions().fontScale >= 1.35;
  const amount = money(row.amount, currency, { sign: true });
  const notes = [row.bought && 'Bought that day: counted from the price paid.', row.unplaced && 'A recent purchase couldn’t be matched: all counted from the last close.',
    row.later && 'Some was bought after the latest price and isn’t counted.',
    row.outside === 'all' && 'Not in your total: its value isn’t known.',
    row.outside === 'part' && 'Part of this isn’t in your total: its value isn’t known.',].filter(Boolean);
  return (
    <View
      accessible
      accessibilityLabel={[row.name, brief ? null : brokerNames(row.brokers), brief ? null : priceLine(row), amount, ...(brief ? [] : notes)].filter(Boolean).join(', ')}
      style={{ paddingVertical: brief ? 6 : 11, borderTopWidth: first ? 0 : 1, borderTopColor: color.line, gap: 2 }}
    >
      <View style={{ flexDirection: stacked ? 'column' : 'row', justifyContent: 'space-between', gap: stacked ? 2 : 12 }}>
        <Text variant="secondary" weight="medium" style={{ flexShrink: 1 }}>
          {brief ? row.symbol : row.name}
        </Text>
        <Text variant="secondary" weight="medium" tone={toneOf(row.amount)} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.3}>
          {amount}
        </Text>
      </View>
      {!brief && (
        <Text variant="small" weight="regular" tone="inkMuted">
          {brokerNames(row.brokers)} · {priceLine(row)}
        </Text>
      )}
      {!brief &&
        notes.map((note) => (
          <Text key={String(note)} variant="small" weight="regular" tone="inkMuted">
            {note}
          </Text>
        ))}
    </View>
  );
}
