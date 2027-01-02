import { Pressable, View } from 'react-native';
import { Text } from '@/components/Text';
import { color, radius, space } from '@/theme/tokens';

export function StockButton({ label, onPress, disabled, accessibilityLabel }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled }}
      onPress={onPress} disabled={disabled}
      style={({ pressed }) => ({
        minHeight: 44, minWidth: 44, paddingHorizontal: space.m, paddingVertical: space.s,
        justifyContent: 'center', alignItems: 'center', borderRadius: radius.control,
        backgroundColor: color.surface, borderWidth: 1, borderColor: color.line,
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      <Text variant="secondary" weight="semibold" align="center">{label}</Text>
    </Pressable>
  );
}

export function StockTabs<T extends string>({ options, value, onChange }: {
  options: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <View accessibilityRole="tablist" style={{
      flexDirection: 'row', backgroundColor: color.sunken, borderRadius: radius.control,
      padding: space.xs, gap: space.xs, borderWidth: 1, borderColor: color.line,
    }}>
      {options.map((option) => (
        <Pressable
          key={option} accessibilityRole="tab" accessibilityState={{ selected: value === option }}
          onPress={() => onChange(option)}
          style={({ pressed }) => ({
            flex: 1, minHeight: 44, minWidth: 44, paddingVertical: space.s, paddingHorizontal: space.xs,
            justifyContent: 'center', alignItems: 'center', borderRadius: radius.control - 3,
            backgroundColor: value === option ? color.surface : 'transparent',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text maxFontSizeMultiplier={1.3} variant="secondary" weight={value === option ? 'semibold' : 'regular'} align="center">{option}</Text>
        </Pressable>
      ))}
    </View>
  );
}
