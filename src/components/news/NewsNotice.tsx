import { View } from 'react-native';
import { Text } from '@/components/Text';
import { StockButton } from '@/components/stock/StockControls';
import { color, radius, space } from '@/theme/tokens';

const clock = (ms: number, now: number) => {
  const at = new Date(ms);
  const sameDay = at.toDateString() === new Date(now).toDateString();
  return at.toLocaleString('en-GB', { ...(sameDay ? {} : { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' });
};

interface Props {
  failed: string[];
  offline: boolean;
  keptFrom: number | null;
  now: number;
  onRetry: () => void;
}

/** Says what couldn't be loaded, and how old what is still shown is. */
export function NewsNotice({ failed, offline, keptFrom, now, onRetry }: Props) {
  if (!failed.length) return null;
  const kept = keptFrom === null ? '' : ` Showing stories loaded at ${clock(keptFrom, now)}.`;
  return (
    <View style={{ gap: space.s, padding: space.m, backgroundColor: color.sunken, borderRadius: radius.row, borderWidth: 1, borderColor: color.line }}>
      <Text variant="secondary" accessibilityRole="alert">
        {offline ? `Can’t reach Yahoo. Check your internet connection.${kept}` : `Couldn’t load news for ${failed.join(', ')}.${kept}`}
      </Text>
      <StockButton label="Try again" onPress={onRetry} />
    </View>
  );
}
