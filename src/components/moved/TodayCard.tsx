import { router } from 'expo-router';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Text } from '@/components/Text';
import { money } from '@/lib/format';
import { coinsOnly, leading, partly } from '@/moved/moves';
import { useMoves, useToday } from '@/moved/queries';
import { dayName } from '@/moved/words';
import { color, radius } from '@/theme/tokens';
import { MoveRow, toneOf } from './MoveRow';

/** Under Overview's total: how much it moved, and what moved it most. For your own accounts. */
export function TodayCard() {
  const query = useMoves();
  const today = useToday();
  const data = query.data;
  if (data && !data.moves.held) return null;

  const latest = data && leading(data.moves.days);
  const others = data?.moves.days.filter((d) => d !== latest) ?? [];
  const title = latest ? dayName(latest.day, today) : 'Today';
  const failed = query.isError && !data;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={failed ? 'Tries again' : 'Shows every holding'}
      onPress={() => (failed ? query.refetch() : router.push('/today'))}
      style={({ pressed }) => ({
        backgroundColor: color.surface, borderRadius: radius.panel, borderWidth: 1, borderColor: color.line,
        padding: 14, gap: 6, opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text variant="body" weight="semibold" style={{ flexShrink: 1 }}>
          {title}
        </Text>
        <Icon name="chevron-right" size={18} tint={color.inkMuted} />
      </View>

      {latest && latest.day !== today && <Muted>Latest change</Muted>}

      {query.isPending && <ActivityIndicator color={color.accent} style={{ alignSelf: 'flex-start' }} accessibilityLabel="Loading" />}
      {failed && <Muted>Couldn’t work out what moved. Tap to try again.</Muted>}

      {data && latest && (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8 }}>
            <Text variant="value" tone={toneOf(latest.total)} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.3} style={{ maxWidth: '100%' }}>
              {money(latest.total, data.currency, { sign: true })}
            </Text>
            {partly(data.moves) && <Muted>so far known</Muted>}
          </View>
          {latest.outside !== null && Math.abs(latest.outside) >= 0.005 && (
            <Muted>
              {money(latest.outside, data.currency, { sign: true })} of this is from holdings that aren’t in your total.
            </Muted>
          )}
          <View>
            {latest.rows.slice(0, 3).map((row, i) => (
              <MoveRow key={row.id} row={row} currency={data.currency} first={i === 0} brief />
            ))}
          </View>
          {others.length > 0 && <Muted>Other days, not added in:</Muted>}
          {others.slice(0, 2).map((d) => (
            <Muted key={d.day}>
              {dayName(d.day, today)}
              {coinsOnly(d) ? ', coins only' : ''}: {money(d.total, data.currency, { sign: true })}
            </Muted>
          ))}
          {others.length > 2 && <Muted>More days are on the next page.</Muted>}
        </>
      )}
      {data && !latest && (
        <Muted>{data.unreached ? 'Couldn’t get prices. Tap for details.' : 'Not known yet. Tap to see why.'}</Muted>
      )}
      {data?.savedFrom && <Muted>Using saved prices. Tap for details.</Muted>}
    </Pressable>
  );
}

const Muted = ({ children }: { children: React.ReactNode }) => (
  <Text variant="small" weight="regular" tone="inkMuted">
    {children}
  </Text>
);
