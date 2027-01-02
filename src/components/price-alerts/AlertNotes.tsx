import { router } from 'expo-router';
import { View } from 'react-native';
import { StockButton } from '@/components/stock/StockControls';
import { Text } from '@/components/Text';
import type { AlertsState } from '@/price-alerts/store';
import { space } from '@/theme/tokens';

/** When alerts are looked at, and anything that keeps these from working. */
export function AlertNotes({ state, codes }: { state: AlertsState; codes: string[] }) {
  const without = state.without.filter((code) => codes.includes(code));
  return (
    <View style={{ gap: space.s }}>
      <Text variant="secondary" tone="inkMuted">
        Checked when you open the app and every few minutes while it’s open. Nothing is checked while it’s closed.
      </Text>
      {!state.enabled && (
        <>
          <Text variant="secondary">Price alerts are switched off in Settings, so none are checked.</Text>
          <StockButton label="Open Settings" onPress={() => router.push('/settings')} />
        </>
      )}
      {!state.allowed && codes.length > 0 && (
        <Text variant="secondary">Notifications aren’t allowed, so a reached alert only shows in the app. You can allow them in iPhone Settings.</Text>
      )}
      {state.enabled && without.length > 0 && (
        <Text variant="secondary">No current price for {without.join(', ')}, so not compared.</Text>
      )}
    </View>
  );
}
