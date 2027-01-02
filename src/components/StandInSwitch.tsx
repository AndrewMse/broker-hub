import { useState } from 'react';
import { Switch, View } from 'react-native';
import { standInSwitch } from '@/book/current';
import { color, radius, space } from '@/theme/tokens';
import { Text } from './Text';

/** Development only: swaps in invented accounts kept in memory. */
export function StandInSwitch() {
  const [on, setOn] = useState(standInSwitch.on);
  if (!standInSwitch.available) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, backgroundColor: color.surface, borderRadius: radius.panel, borderWidth: 1, borderColor: color.line, padding: 16 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="body">Stand-in accounts</Text>
        <Text variant="small" weight="regular" tone="inkMuted">
          Development only. Invented figures, kept until the app reloads.
        </Text>
      </View>
      <Switch
        value={on}
        onValueChange={(next) => {
          setOn(next);
          standInSwitch.set(next);
        }}
        trackColor={{ true: color.accent }}
        accessibilityLabel="Stand-in accounts"
      />
    </View>
  );
}
