import * as Haptics from 'expo-haptics';
import { Pressable, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { color, radius } from '@/theme/tokens';
import { Text } from './Text';

interface Props<T extends string> {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  labels?: Partial<Record<T, string>>;
  /** Short codes such as 1D, 1W, 1M: keep each chip whole and wrap across rows at huge text sizes. */
  compact?: boolean;
  accessibilityLabel?: string;
  style?: ViewStyle;
}

/**
 * Large-text-safe tab switcher with >=44pt touch targets.
 * Avoids cramped equal-width columns that split words or range codes across lines.
 */
export function SwitchTabs<T extends string>({
  options,
  value,
  onChange,
  labels,
  compact = false,
  accessibilityLabel,
  style,
}: Props<T>) {
  const { fontScale } = useWindowDimensions();
  const stackFull = !compact && fontScale >= 1.45 && options.length <= 3;

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[
        {
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 3,
          backgroundColor: color.sunken,
          borderRadius: radius.control,
          padding: 3,
          borderWidth: 1,
          borderColor: color.line,
        },
        style,
      ]}
    >
      {options.map((o) => {
        const active = o === value;
        const text = labels?.[o] ?? o;
        return (
          <Pressable
            key={o}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={text}
            onPress={() => {
              if (!active) Haptics.selectionAsync();
              onChange(o);
            }}
            style={({ pressed }) => ({
              flexGrow: 1,
              flexBasis: stackFull ? '100%' : compact ? 52 : 120,
              minWidth: compact ? 52 : 110,
              minHeight: 44,
              paddingHorizontal: compact ? 10 : 14,
              paddingVertical: 8,
              borderRadius: radius.control - 3,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: active ? color.surface : pressed ? 'rgba(255,255,255,0.45)' : 'transparent',
              borderWidth: 1,
              borderColor: active ? color.line : 'transparent',
            })}
          >
            <Text maxFontSizeMultiplier={compact ? 1.5 : undefined}
              variant="secondary"
              weight={active ? 'semibold' : 'regular'}
              tone={active ? 'ink' : 'inkMuted'}
              align="center"
              numberOfLines={compact ? 1 : 2}
            >
              {text}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
