import { View } from 'react-native';
import { useDataMode } from '@/api/mode';
import { Loading } from '@/components/States';
import { StockButton } from '@/components/stock/StockControls';
import { Text } from '@/components/Text';
import { reload } from '@/price-alerts/store';
import { useAlerts } from '@/price-alerts/use-alerts';
import { color, radius, space } from '@/theme/tokens';
import { AlertCard } from './AlertCard';
import { AlertNotes } from './AlertNotes';
import { StrikeAlerts } from './StrikeAlerts';

/** Every alert, those with something to say first. */
export function AlertList() {
  const state = useAlerts();
  const mode = useDataMode();
  const alerts = [...(state.alerts ?? [])].sort((a, b) =>
    Number(a.status.is === 'on') - Number(b.status.is === 'on') || a.code.localeCompare(b.code) || a.price - b.price);

  if (state.failed) {
    return (
      <View style={{ gap: space.s }}>
        <Text accessibilityRole="alert">Couldn’t open your price alerts.</Text>
        <StockButton label="Try again" onPress={reload} />
      </View>
    );
  }
  if (!state.alerts) return <Loading />;
  return (
    <View style={{ gap: space.m }}>
      <AlertNotes state={state} codes={alerts.map((a) => a.code)} />
      {mode === 'real' && <StrikeAlerts alerts={alerts} />}
      {alerts.map((alert) => <AlertCard key={alert.id} alert={alert} named />)}
      {!alerts.length && (
        <View style={{ padding: space.xl, backgroundColor: color.surface, borderRadius: radius.row, gap: space.xs }}>
          <Text variant="title">No price alerts yet</Text>
          <Text variant="secondary" tone="inkMuted">Open a stock from Markets or your holdings, then add an alert at the end of its page.</Text>
        </View>
      )}
    </View>
  );
}
