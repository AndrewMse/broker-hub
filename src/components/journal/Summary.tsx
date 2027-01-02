import { View } from 'react-native';
import { Card } from '@/components/practice-order/ui';
import { Text } from '@/components/Text';
import { overTime, type Finished } from '@/journal/model';
import { perReason, type ReasonResult } from '@/practice';
import { space } from '@/theme/tokens';
import { count, monthName, periodText, resultText, resultTone } from './words';

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export type Summed = Finished & { reason: string };

/** What was made over time and by each reason, for trades in one currency. */
export function Summary({ trades, currency, fees }: { trades: Summed[]; currency: string; fees: string }) {
  const time = overTime(trades);
  // A trade with an unknown result can't be counted for its reason
  const reasons = perReason(
    trades.flatMap((t) => (t.amount === null ? [] : [{ reason: t.reason, result: t.amount, closed: t.on }])),
  ).sort((a, b) => b.total - a.total);

  return (
    <>
      <Card title="Results over time">
        <Text>{`In all: ${lowerFirst(periodText(time.all, currency))}.`}</Text>
        {time.months.map((m) => (
          <View key={m.month} accessible style={{ gap: 2 }}>
            <Text variant="secondary" weight="semibold">
              {monthName(m.month)}
            </Text>
            <Text variant="secondary">{periodText(m, currency)}</Text>
          </View>
        ))}
        <Text variant="secondary" tone="inkMuted">
          {fees}
        </Text>
      </Card>
      {reasons.length > 0 && (
        <Card title="What each reason has made or lost">
          {reasons.map((r) => (
            <Reason key={r.reason.toLowerCase()} result={r} currency={currency} />
          ))}
          <Text variant="secondary" tone="inkMuted">
            A few lucky or unlucky trades prove nothing, so wait for 10 or more for a reason.
          </Text>
        </Card>
      )}
    </>
  );
}

function Reason({ result: r, currency }: { result: ReasonResult; currency: string }) {
  return (
    <View accessible style={{ gap: 2, paddingVertical: space.xs }}>
      <Text weight="semibold">{r.reason || 'No reason given'}</Text>
      <Text variant="secondary" tone={resultTone(r.total)}>
        {resultText(r.total, currency)}
      </Text>
      <Text variant="secondary">
        {`${count(r.count, 'finished trade')}, ${r.won} made money. On average: ${resultText(r.average, currency).toLowerCase()}. ${
          r.worst < 0 ? `Worst: ${resultText(r.worst, currency).toLowerCase()}.` : 'None lost money.'
        }${r.few ? ' Too few to judge.' : ''}`}
      </Text>
    </View>
  );
}
