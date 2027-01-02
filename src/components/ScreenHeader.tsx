import type { ReactNode } from 'react';
import { View } from 'react-native';
import { SampleLabel } from './SampleLabel';
import { Text } from './Text';

export function ScreenHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 44 }}>
      <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 4 }}>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        <SampleLabel />
      </View>
      {right}
    </View>
  );
}
