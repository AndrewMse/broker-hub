import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/Text';
import { color, radius, space } from '@/theme/tokens';
import { estimateNote, xtbNote } from './presentation';

export function TaxPage({ title, children }: { title: string; children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  return <>
    <Stack.Screen options={{ title }} />
    <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: space.s, paddingBottom: bottom + space.xl, gap: space.l }}>
      <View style={{ gap: space.xs }}>
        <Text variant="secondary" tone="inkMuted">{xtbNote} {estimateNote}</Text>
      </View>
      {children}
    </ScrollView>
  </>;
}

export function TaxAction({ label, onPress, disabled, selected }: {
  label: string; onPress: () => void; disabled?: boolean; selected?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
    style={{ minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: selected ? color.accent : color.line,
      backgroundColor: selected ? color.sunken : color.surface, paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: radius.control }}>
    <Text variant="secondary" weight="semibold" tone={disabled ? 'inkMuted' : 'accent'}>{label}</Text>
  </Pressable>;
}
