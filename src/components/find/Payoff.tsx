import { View } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { Text } from '@/components/Text';
import { Panel } from '@/components/Section';
import { payoff } from '@/find/calculations';
import type { Right } from '@/logic/options';
import { color, space } from '@/theme/tokens';
import { dollars, NumberField, useNumberField } from './Controls';

export function Payoff({ right, strike, premium, contracts, basis, spot }: {
  right: Right; strike: number; premium: number; contracts: number; basis: number | null; spot: number;
}) {
  const result = payoff(right, strike, premium, contracts, basis);
  const scenario = useNumberField();
  const hi = Math.max(spot, strike, result.even ?? 0) * 1.35;
  const xs = [0, strike, hi];
  const values = xs.map(result.at);
  const min = Math.min(0, ...values), max = Math.max(0, ...values);
  const y = (value: number) => 110 - (value - min) / (max - min || 1) * 100;
  const at = scenario.empty ? spot : scenario.value;
  return (
    <Panel style={{ paddingVertical: space.l, gap: space.m }}>
      <Text variant="title" accessibilityRole="header">Result at expiry</Text>
      <Text>{right === 'call' && basis !== null ? 'Includes the shares used for this call, measured from their cost.' : 'Result for the option alone.'} Before fees and tax.</Text>
      <Text>{result.even === null ? 'There is no break-even at a possible share price.' : `Break-even is ${dollars(result.even)} per share.`}</Text>
      <Text>{result.best < 0 ? `Even the best outcome loses ${dollars(-result.best)}.` : `The most you can make is ${dollars(result.best)}.`}</Text>
      <Text>{result.signedWorst === null ? 'There is no limit to the possible loss if you sell the call without shares.'
        : result.signedWorst >= 0 ? 'There is no loss at any share price in this calculation.'
        : `The most you can lose is ${dollars(-result.signedWorst)} if the share falls to zero.`}</Text>
      <View accessible accessibilityRole="image" accessibilityLabel={`Result from a share price of zero to ${dollars(hi)}.`}>
        <Svg width="100%" height={120} viewBox="0 0 300 120" preserveAspectRatio="none">
          <Line x1="0" x2="300" y1={y(0)} y2={y(0)} stroke={color.inkMuted} strokeDasharray="4 4" />
          <Polyline points={xs.map((x, i) => `${x / hi * 300},${y(values[i])}`).join(' ')}
            fill="none" stroke={color.accent} strokeWidth={2.5} />
          {result.even !== null && <Circle cx={result.even / hi * 300} cy={y(0)} r={4}
            fill={color.surface} stroke={color.accent} strokeWidth={2} />}
          {at !== null && at <= hi && <Circle cx={at / hi * 300} cy={y(result.at(at))} r={3} fill={color.accent} />}
        </Svg>
      </View>
      <Text variant="secondary">Share price at expiry · {dollars(0)} to {dollars(hi)}</Text>
      <NumberField label="Try a share price at expiry" field={scenario} fallback={`Using the latest share price, ${dollars(spot)}.`} />
      {at !== null && <Text accessibilityLiveRegion="polite">At {dollars(at)} per share, your result is {dollars(result.at(at))}.</Text>}
    </Panel>
  );
}
