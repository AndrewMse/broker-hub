import { useState } from 'react';
import { View } from 'react-native';
import { AlertCard } from '@/components/price-alerts/AlertCard';
import { AlertEditor } from '@/components/price-alerts/AlertEditor';
import { AlertNotes } from '@/components/price-alerts/AlertNotes';
import { Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { reload } from '@/price-alerts/store';
import { useAlerts } from '@/price-alerts/use-alerts';
import { space } from '@/theme/tokens';
import { StockButton } from './StockControls';

export function StockAlerts({ code }: { code: string }) {
  const state = useAlerts();
  const [adding, setAdding] = useState(false);
  const mine = (state.alerts ?? []).filter((a) => a.code === code);
  return (
    <View style={{ gap: space.s }}>
      <Text variant="title" accessibilityRole="header">Price alerts</Text>
      {state.failed ? (
        <>
          <Text accessibilityRole="alert">Couldn’t open your price alerts.</Text>
          <StockButton label="Try again" onPress={reload} />
        </>
      ) : !state.alerts ? <Loading /> : (
        <>
          {mine.map((alert) => <AlertCard key={alert.id} alert={alert} />)}
          {!mine.length && <Text variant="secondary" tone="inkMuted">Be told when the price gets to a figure you choose.</Text>}
          <StockButton label="Add a price alert" onPress={() => setAdding(true)} />
          <AlertNotes state={state} codes={mine.length ? [code] : []} />
          {adding && <AlertEditor code={code} onDone={() => setAdding(false)} />}
        </>
      )}
    </View>
  );
}
