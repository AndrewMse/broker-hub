import { View } from 'react-native';
import { BarFieldChart } from '@/components/BarFieldChart';
import { Text } from '@/components/Text';
import { dataDate, percent } from '@/lib/format';
import type { PracticeView } from '@/practice';
import { color, radius, space } from '@/theme/tokens';
import { chartSeries, missingNote, resultFraction, unpriced } from './present';
import { Card, Line, Title } from './ui';
import { dollars, signed, toneOf } from './words';

export function Summary({ view }: { view: PracticeView }) {
  const fraction = resultFraction(view);
  const missing = missingNote(unpriced(view));
  const result = view.result === null ? 'Unknown' : `${signed(view.result)}${fraction === null ? '' : ` (${percent(fraction, 2)})`}`;
  return (
    <View style={{ backgroundColor: color.surface, borderRadius: radius.panel, borderWidth: 2, borderColor: color.accentMid, padding: space.l, gap: space.m }}>
      <View style={{ alignSelf: 'flex-start', backgroundColor: color.accentSoft, borderRadius: radius.round, paddingHorizontal: 12, paddingVertical: 6 }}>
        <Text variant="small">Practice money</Text>
      </View>
      <Text variant="secondary" tone="inkMuted">
        Not real money. It is never counted in your portfolio or your tax.
      </Text>
      <View accessible accessibilityLabel={`Practice account total: ${dollars(view.total)}`}>
        <Text variant="secondary" tone="inkMuted">
          Practice account total
        </Text>
        <Text variant="value" adjustsFontSizeToFit numberOfLines={1}>
          {dollars(view.total)}
        </Text>
      </View>
      {missing && <Text variant="secondary">{missing}</Text>}
      {view.total !== null && view.positions.some((p) => p.waitingForClose) && (
        <Text variant="secondary">An expired option is still counted at an estimate, until its closing price is known.</Text>
      )}
      <View style={{ gap: space.s }}>
        <Line label="Result since the start" value={result} tone={toneOf(view.result)} />
        <Line label="Started with" value={dollars(view.startingCash)} />
        <Line label="Cash" value={dollars(view.cash)} />
        <Line label="Cash set aside for sold puts" value={dollars(view.setAside)} />
        <Line label="Free cash" value={dollars(view.freeCash)} />
        <Line label="Fees paid" value={dollars(view.fees)} />
      </View>
    </View>
  );
}

export function History({ history }: { history: PracticeView['history'] }) {
  const chart = chartSeries(history);
  return (
    <Card>
      <Title>Total over time</Title>
      {chart ? (
        <>
          <View accessible accessibilityLabel={`Practice total from ${dataDate(chart.from)} to ${dataDate(chart.to)}: ${signed(chart.change)}`}>
            <BarFieldChart series={chart.series} range={chart.range} height={160} formatDelta={(d) => signed(d)} />
          </View>
          <Text variant="secondary" tone="inkMuted">
            {`${dataDate(chart.from)} to ${dataDate(chart.to)}: ${signed(chart.change)}`}
          </Text>
        </>
      ) : (
        <Text variant="secondary" tone="inkMuted">
          There aren’t enough days for a chart yet. After your first practice trade, one total is saved on each day the app is open, and the
          chart starts with the second.
        </Text>
      )}
    </Card>
  );
}
