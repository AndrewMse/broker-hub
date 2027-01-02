import { View } from 'react-native';
import { useDataMode } from '@/api/mode';
import { color, radius } from '@/theme/tokens';
import { Text } from './Text';

/** On every screen that shows sample data, so nobody takes it for their own. */
export function SampleLabel() {
  if (useDataMode() !== 'sample') return null;
  return (
    <View style={{ alignSelf: 'flex-start', backgroundColor: color.accentSoft, borderRadius: radius.round, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text variant="small" tone="accent">
        Sample data
      </Text>
    </View>
  );
}
