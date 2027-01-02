import { useQueryClient } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dataSwitch } from '@/api/client';
import { useDataMode } from '@/api/mode';
import { brokerNames, MoveRow, toneOf } from '@/components/moved/MoveRow';
import { Button } from '@/components/Button';
import { SampleLabel } from '@/components/SampleLabel';
import { Panel } from '@/components/Section';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { money } from '@/lib/format';
import { partly } from '@/moved/moves';
import { useMoves, useToday } from '@/moved/queries';
import { refreshFigures } from '@/moved/refresh';
import { dayName, holdingCount, optionsLine, reason } from '@/moved/words';
import { color, space } from '@/theme/tokens';

/** Every holding's part in the latest move, biggest first, a day at a time. */
export default function Today() {
  const mode = useDataMode();
  const query = useMoves();
  const client = useQueryClient();
  const refresh = () => refreshFigures(client);
  const [pulling, setPulling] = useState(false);
  const { bottom } = useSafeAreaInsets();

  return (
    <>
      <Stack.Screen options={{ title: 'Today' }} />
      <ScrollView
        refreshControl={mode === 'real' ? <RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); void refresh().finally(() => setPulling(false)); }} tintColor={color.accent} /> : undefined}
        contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: space.s, paddingBottom: bottom + space.xl, gap: space.l }}
      >
        <SampleLabel />
        {mode === 'finding' && <Loading />}
        {mode === 'failed' && <LoadError what="your accounts" onRetry={() => { void dataSwitch.refresh().catch(() => {}); }} />}
        {mode === 'sample' && <Text>This page works with your own accounts. Add one in Brokers to see what moved your money.</Text>}
        {mode === 'real' && (query.data ? <Moved data={query.data} retry={refresh} />
          : query.isError ? <LoadError what="what moved" onRetry={() => query.refetch()} />
          : <Loading />)}
      </ScrollView>
    </>
  );
}

function Moved({ data, retry }: { data: NonNullable<ReturnType<typeof useMoves>['data']>; retry: () => void }) {
  const { moves, currency, savedFrom, unreached } = data;
  const today = useToday();
  if (!moves.held) return <Text>You don’t hold anything yet, so there is nothing to move.</Text>;
  const count = moves.left.length;

  return (
    <>
      {(savedFrom || unreached) && (
        <View style={{ gap: space.m }}>
          <Text variant="secondary">
            {savedFrom
              ? `Couldn’t get new prices. Some or all of these use saved ones from ${new Date(savedFrom).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.${unreached ? ' Others couldn’t be reached at all.' : ''}`
              : 'Some prices or exchange rates couldn’t be reached. Check your connection.'}
          </Text>
          <Button label="Try again" kind="secondary" onPress={retry} style={{ height: undefined, minHeight: 54, paddingVertical: 10 }} />
        </View>
      )}
      {!moves.days.length && <Text>No change can be worked out yet.</Text>}

      {moves.days.map((day) => (
        <View key={day.day} style={{ gap: space.m }}>
          <View accessible accessibilityRole="header" style={{ gap: 2 }}>
            <Text variant="title">{dayName(day.day, today)}</Text>
            <Text variant="value" tone={toneOf(day.total)} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.3}>
              {money(day.total, currency, { sign: true })}
            </Text>
            <Text variant="secondary" tone="inkMuted">
              From {holdingCount(day.rows.length)}
              {partly(moves) ? ', so far known' : ''}
            </Text>
            {day.outside !== null && (
              <Text variant="secondary">
                Includes {money(day.outside, currency, { sign: true })} from holdings that aren’t in your total.
              </Text>
            )}
          </View>
          <Panel>
            {day.rows.map((row, i) => (
              <MoveRow key={row.id} row={row} currency={currency} first={i === 0} />
            ))}
          </Panel>
        </View>
      ))}

      {(moves.options > 0 || count > 0) && (
        <View style={{ gap: space.m }}>
          <Text variant="title" accessibilityRole="header">
            Not counted
          </Text>
          {moves.options > 0 && <Text variant="secondary">{optionsLine(moves.options)}</Text>}
          {count > 0 && (
            <Panel>
              {moves.left.map((l, i) => (
                <View key={l.id} accessible style={{ paddingVertical: 11, gap: 2, borderTopWidth: i ? 1 : 0, borderTopColor: color.line }}>
                  <Text variant="secondary" weight="medium">{l.name}</Text>
                  <Text variant="small" weight="regular" tone="inkMuted">
                    {brokerNames(l.brokers)} · {reason(l.why)}
                  </Text>
                </View>
              ))}
            </Panel>
          )}
        </View>
      )}

      {moves.days.length > 1 && (
        <Text variant="small" weight="regular" tone="inkMuted">
          Exchanges are open at different times, so each day has its own total. The days aren’t added together.
        </Text>
      )}
      <Text variant="small" weight="regular" tone="inkMuted">
        Cash changing with exchange rates isn’t counted. Each figure is the price change since the close before it, at today’s exchange rate, for what each broker last said you hold. Coins trade all day, every day, so theirs is the change since the day before. Your total uses a broker’s own price when that is newer, so the two can differ a little.
      </Text>
    </>
  );
}
