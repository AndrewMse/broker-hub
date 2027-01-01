import { router, Stack } from 'expo-router';
import { usePreventRemove } from 'expo-router/react-navigation';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { AccessibilityInfo, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Panel } from '@/components/Section';
import { Text } from '@/components/Text';
import { color, flagPalette, radius, space } from '@/theme/tokens';

/**
 * Leaving is held back while an order is on its way, so its answer is seen. `presentation` isn't set
 * here: changing it after the screen is shown drops all of these options.
 */
export function Sheet({ title, step, busy, children }: { title: string; step: string; busy: boolean; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollView>(null);
  usePreventRemove(busy, () => AccessibilityInfo.announceForAccessibility('Wait: the order is being placed.'));
  // One object per state: a new one on every render sends Expo Router into a loop
  const options = useMemo(() => ({ title, gestureEnabled: !busy, headerBackVisible: !busy }), [title, busy]);
  // Each step starts at its top
  useEffect(() => scroll.current?.scrollTo({ y: 0, animated: false }), [step]);
  return (
    <>
      <Stack.Screen options={options} />
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ padding: space.gutter, paddingBottom: insets.bottom + space.xxl, gap: space.l }}
      >
        <View style={{ alignSelf: 'flex-start', backgroundColor: color.accentSoft, borderRadius: radius.round, paddingHorizontal: 12, paddingVertical: 6 }}>
          <Text variant="small" tone="ink">
            Practice money
          </Text>
        </View>
        {children}
      </ScrollView>
    </>
  );
}

export const leaveSheet = () => (router.canGoBack() ? router.back() : router.replace('/practice'));

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Panel style={{ paddingVertical: space.m, gap: space.s }}>
      {title && (
        <Text weight="semibold" accessibilityRole="header">
          {title}
        </Text>
      )}
      {children}
    </Panel>
  );
}

/** A name and its figure, side by side when they fit and stacked when the text is large. */
export function Line({ label, value }: { label: string; value: string }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.m }}>
      <Text variant="secondary" tone="inkMuted">
        {label}
      </Text>
      <Text variant="secondary" weight="semibold" style={{ flexShrink: 1 }}>
        {value}
      </Text>
    </View>
  );
}

export function Warn({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <View accessibilityRole="alert" style={{ backgroundColor: flagPalette.warn.bg, borderRadius: radius.row, padding: space.m, gap: space.xs }}>
      <Text weight="semibold" tone={flagPalette.warn.fg}>
        {title}
      </Text>
      {typeof children === 'string' ? <Text variant="secondary">{children}</Text> : children}
    </View>
  );
}

export function Action({ label, onPress, second, disabled }: { label: string; onPress: () => void; second?: boolean; disabled?: boolean }) {
  return (
    <Button
      label={label}
      onPress={onPress}
      disabled={disabled}
      kind={second ? 'secondary' : 'primary'}
      // Grows with large text instead of cutting it off
      style={{ height: undefined, minHeight: 54, paddingVertical: space.m, paddingHorizontal: space.l }}
    />
  );
}

/** Reads a result aloud when it appears. */
export function Result({ title, children }: { title: string; children?: ReactNode }) {
  useEffect(() => AccessibilityInfo.announceForAccessibility(title), [title]);
  return (
    <View style={{ gap: space.s }}>
      <Text variant="title" accessibilityRole="header">
        {title}
      </Text>
      {typeof children === 'string' ? <Text>{children}</Text> : children}
    </View>
  );
}
