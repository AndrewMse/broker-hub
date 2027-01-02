import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Section } from '@/components/Section';
import { Text } from '@/components/Text';
import { color, space } from '@/theme/tokens';
import type { WorthScreen } from '@/worth/items';
import { useWorthALook } from '@/worth/queries';

const screens: Record<WorthScreen, Href> = {
  options: { pathname: '/(tabs)/options', params: { view: 'positions' } },
  calendar: '/calendar',
  brokers: '/(tabs)/brokers',
  declaration: '/tax/declaration',
  closeLoss: '/close-loss',
};
const shown = 5;

/** Overview's short list of what needs attention, for your own accounts. No card when there is nothing. */
export function WorthALook() {
  const { items, failed, retry } = useWorthALook();
  const [all, setAll] = useState(false);
  if (!items.length && !failed) return null;
  const list = all ? items : items.slice(0, shown);

  return (
    <Section title="Worth a look">
      {failed && <Line first text="Couldn’t check for things worth a look. Tap to try again." onPress={retry} />}
      {list.map((item, i) => (
        <Line key={item.id} first={i === 0 && !failed} text={item.text} onPress={() => router.push(screens[item.to])} />
      ))}
      {items.length > shown && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setAll(!all)}
          style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center', borderTopWidth: 1, borderTopColor: color.line }}
        >
          <Text variant="secondary" weight="medium" tone="accent">
            {all ? 'Show fewer' : `Show all ${items.length}`}
          </Text>
        </Pressable>
      )}
    </Section>
  );
}

function Line({ text, first, onPress }: { text: string; first: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: space.s, paddingVertical: 12,
        borderTopWidth: first ? 0 : 1, borderTopColor: color.line, opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flex: 1 }}>
        <Text variant="secondary">{text}</Text>
      </View>
      <Icon name="chevron-right" size={18} tint={color.inkMuted} />
    </Pressable>
  );
}
