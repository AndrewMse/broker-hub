import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { space } from '@/theme/tokens';

/** A scrolling page that keeps what is being typed above the keyboard. */
export function Page({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={{ padding: space.gutter, paddingBottom: insets.bottom + space.xxl, gap: space.l }}
    >
      {children}
    </ScrollView>
  );
}
