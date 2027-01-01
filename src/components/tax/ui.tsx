import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, ScrollView, TextInput, useWindowDimensions, View, type KeyboardTypeOptions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/Text';
import { number } from '@/lib/format';
import { color, radius, space, type } from '@/theme/tokens';
import type { Amount } from './entry';
import { estimateNote, xtbNote } from './presentation';

export function TaxPage({ title, children }: { title: string; children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen options={{ title }} />
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: space.gutter, paddingTop: space.s, paddingBottom: bottom + space.xl, gap: space.xl }}>
        <Text variant="secondary" tone="inkMuted">
          {xtbNote} {estimateNote}
        </Text>
        {children}
      </ScrollView>
    </>
  );
}

export function TaxAction({ label, onPress, disabled, selected, accessibilityLabel }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        minWidth: 44,
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: selected ? color.accent : color.line,
        backgroundColor: selected ? color.accentSoft : color.surface,
        paddingHorizontal: space.m,
        paddingVertical: space.s,
        borderRadius: radius.control,
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}>
      <Text variant="secondary" weight="semibold" tone="ink" align="center">
        {label}
      </Text>
    </Pressable>
  );
}

/** A row of choices that wraps. */
export function Choices({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>{children}</View>;
}

/** A name and a figure, side by side, or one under the other with large text. */
export function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const stacked = useWindowDimensions().fontScale >= 1.35;
  return (
    <View accessible style={{ flexDirection: stacked ? 'column' : 'row', justifyContent: 'space-between', gap: stacked ? 0 : space.m }}>
      <Text variant="secondary" tone="inkMuted" style={{ flexShrink: 1 }}>
        {label}
      </Text>
      <Text variant="secondary" weight={strong ? 'semibold' : 'regular'}>
        {value}
      </Text>
    </View>
  );
}

export function Field({ label, value, onChange, hint, keyboard = 'decimal-pad', capitals }: {
  label: string;
  value: string;
  onChange: (text: string) => void;
  hint?: string;
  keyboard?: KeyboardTypeOptions;
  capitals?: boolean;
}) {
  return (
    <View style={{ gap: space.xs }}>
      <Text variant="secondary" weight="semibold">
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={hint}
        value={value}
        onChangeText={onChange}
        keyboardType={keyboard}
        autoCapitalize={capitals ? 'characters' : 'none'}
        autoCorrect={false}
        style={[type.body, { lineHeight: undefined, minHeight: 48, color: color.ink, backgroundColor: color.sunken, borderRadius: radius.control, paddingHorizontal: space.m, paddingVertical: space.s }]}
      />
      {hint && (
        <Text variant="secondary" tone="inkMuted">
          {hint}
        </Text>
      )}
    </View>
  );
}

/** What is wrong with a typed number, or which of two numbers was meant. */
export function AmountProblem({ read, onPick }: { read: Amount; onPick: (value: number) => void }) {
  if (read.status === 'error') {
    return (
      <Text variant="secondary" tone="loss" accessibilityLiveRegion="polite">
        {read.message}
      </Text>
    );
  }
  if (read.status !== 'ambiguous') return null;
  return (
    <View style={{ gap: space.s }} accessibilityLiveRegion="polite">
      <Text variant="secondary">Which number did you mean?</Text>
      <Choices>
        {read.choices.map((choice) => (
          <TaxAction key={choice} label={number(choice, 3)} onPress={() => onPick(choice)} />
        ))}
      </Choices>
    </View>
  );
}
