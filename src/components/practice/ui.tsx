import { router, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Panel } from '@/components/Section';
import { Text } from '@/components/Text';
import { color, flagPalette, radius, space } from '@/theme/tokens';

export const go = (href: string) => router.push(href as Href);

export function Card({ children }: { children: ReactNode }) {
  return <Panel style={{ paddingVertical: space.m, gap: space.s }}>{children}</Panel>;
}

export function Title({ children }: { children: ReactNode }) {
  return (
    <Text variant="title" accessibilityRole="header">
      {children}
    </Text>
  );
}

/** A name and its figure, side by side when they fit and stacked when the text is large. */
export function Line({ label, value, tone }: { label: string; value: string; tone?: 'gain' | 'loss' | 'ink' }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.m }}>
      <Text variant="secondary" tone="inkMuted">
        {label}
      </Text>
      <Text variant="secondary" weight="semibold" tone={tone ?? 'ink'} style={{ flexShrink: 1 }}>
        {value}
      </Text>
    </View>
  );
}

export function Warn({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: flagPalette.warn.bg, borderRadius: radius.row, padding: space.m, gap: space.xs }}>
      <Text variant="secondary" weight="semibold" tone={flagPalette.warn.fg}>
        {title}
      </Text>
      {typeof children === 'string' ? <Text variant="secondary">{children}</Text> : children}
    </View>
  );
}

/** Buttons side by side, wrapping under each other when the text is large. */
export function Buttons({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>{children}</View>;
}

/** A whole row that opens another page. */
export function LinkRow({ label, note, onPress }: { label: string; note: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${note}`}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.m,
        backgroundColor: color.surface,
        borderRadius: radius.row,
        borderWidth: 1,
        borderColor: color.line,
        padding: 14,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flex: 1, gap: space.xs }}>
        <Text>{label}</Text>
        <Text variant="secondary" tone="inkMuted">
          {note}
        </Text>
      </View>
      <Icon name="chevron-right" size={18} tint={color.inkMuted} />
    </Pressable>
  );
}
