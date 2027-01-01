import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { Text } from '@/components/Text';
import { price, shortDate } from '@/lib/format';
import type { StockFacts } from '@/prices/types';
import { color, space } from '@/theme/tokens';
import { chartRanges, historyFor } from '@/watchlist/stock';
import type { ChartRange } from '@/watchlist/stock';
import { StockTabs } from './StockControls';

const height = 136;
const inset = 6;

function PriceLine({ points, currency }: { points: StockFacts['points']; currency: string }) {
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const closes = points.map((point) => point.close);
  const low = Math.min(...closes);
  const high = Math.max(...closes);
  const count = points.length;
  const x = (i: number) => inset + (Math.max(0, width - 2 * inset) * i) / (count - 1);
  const y = (close: number) => high === low ? height / 2 : inset + ((high - close) / (high - low)) * (height - 2 * inset);
  const last = count - 1;
  const visible = selected === null ? null : points[selected];
  const setPoint = (i: number) => setSelected(Math.min(last, Math.max(0, i)));

  return (
    <View style={{ gap: space.s }}>
      <Pressable
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onPress={(event) => {
          if (width > 2 * inset) setPoint(Math.round(((event.nativeEvent.locationX - inset) / (width - 2 * inset)) * last));
        }}
        accessibilityRole="adjustable"
        accessibilityLabel="Daily stock prices"
        accessibilityHint="Swipe up or down to read another day."
        accessibilityValue={{ text: visible ? `${shortDate(visible.date, true)}, ${price(visible.close, currency)}` : 'Choose a day' }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => setPoint((selected ?? last) + (event.nativeEvent.actionName === 'increment' ? 1 : -1))}
        style={{ height }}
      >
        <View pointerEvents="none">
          {width > 0 && (
            <Svg width={width} height={height} accessible={false}>
              {[0.25, 0.5, 0.75].map((row) => <Line key={row} x1={0} x2={width} y1={row * height} y2={row * height} stroke={color.line} />)}
              <Polyline points={closes.map((close, i) => `${x(i)},${y(close)}`).join(' ')} fill="none"
                stroke={color.accent} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
              {selected !== null && (
                <>
                  <Line x1={x(selected)} x2={x(selected)} y1={0} y2={height} stroke={color.inkMuted} strokeDasharray="4 4" />
                  <Circle cx={x(selected)} cy={y(closes[selected])} r={5} fill={color.accent} />
                </>
              )}
            </Svg>
          )}
        </View>
      </Pressable>
      <Text variant="secondary" tone="inkMuted">
        {visible ? `${shortDate(visible.date, true)} · ${price(visible.close, currency)}`
          : `${shortDate(points[0].date, true)} to ${shortDate(points[last].date, true)}`}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: space.s }}>
        <Text variant="secondary">Low {price(low, currency)}</Text>
        <Text variant="secondary">High {price(high, currency)}</Text>
      </View>
    </View>
  );
}

export function StockChart({ facts, today, currency }: { facts: StockFacts; today: string; currency: string }) {
  const [range, setRange] = useState<ChartRange>('1 month');
  const points = historyFor(facts.points, range, today);
  return (
    <View style={{ gap: space.m }}>
      <Text variant="title" accessibilityRole="header">Price history</Text>
      <StockTabs options={chartRanges} value={range} onChange={setRange} />
      {points.length > 1 ? <PriceLine key={range + points.length} points={points} currency={currency} />
        : <Text variant="secondary" tone="inkMuted">There aren’t enough prices to draw this chart yet.</Text>}
    </View>
  );
}
