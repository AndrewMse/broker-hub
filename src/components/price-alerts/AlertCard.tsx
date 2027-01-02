import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { StockButton } from '@/components/stock/StockControls';
import { Text } from '@/components/Text';
import type { PriceAlert } from '@/price-alerts/model';
import { removeAlert, turnOnAlert } from '@/price-alerts/store';
import { lineText, statusText } from '@/price-alerts/words';
import { color, flagPalette, radius, space } from '@/theme/tokens';
import { AlertEditor } from './AlertEditor';

const refused = {
  stillThere: 'The price is still there, so it would go off at once. Edit it to choose another price.',
  waiting: 'Another alert is already waiting for this price, so this one wasn’t turned on.',
  oldPrice: 'The latest price from Yahoo is old, so it wasn’t turned on. Try again later.',
  noPrice: 'Couldn’t get a price from Yahoo, so it wasn’t turned on.',
  stopped: '',
  gone: '',
  on: '',
};

/** One alert, with its mark once it has been reached or stopped. `named` also says which stock. */
export function AlertCard({ alert, named }: { alert: PriceAlert; named?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const status = statusText(alert);
  const marked = alert.status.is !== 'on';
  const line = lineText(alert);
  const about = `${alert.code} ${line.toLowerCase()}`;

  async function act(task: () => Promise<string>) {
    setBusy(true);
    setMessage('');
    try {
      setMessage(await task());
    } catch {
      setMessage('Couldn’t change the alert.');
    }
    setBusy(false);
  }

  return (
    <View style={{
      gap: space.s, padding: space.m, borderRadius: radius.row, borderWidth: 1,
      backgroundColor: marked ? flagPalette.warn.bg : color.surface, borderColor: marked ? flagPalette.warn.dot : color.line,
    }}>
      {named && (
        <Pressable
          accessibilityRole="button" accessibilityHint="Opens the stock page"
          onPress={() => router.push({ pathname: '/stock/[code]', params: { code: alert.code } })}
          style={{ minHeight: 44, justifyContent: 'center' }}
        >
          <Text weight="semibold">{alert.name}</Text>
          <Text variant="secondary" tone="inkMuted">{alert.code}</Text>
        </Pressable>
      )}
      <Text>{line}</Text>
      {status && <Text variant="secondary" tone={flagPalette.warn.fg} accessibilityRole="alert">{status}</Text>}
      {alert.until !== null && alert.status.is === 'on' && <Text variant="small" tone="inkMuted">Strike of an option you sold.</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>
        {alert.status.is === 'reached' && (
          <StockButton label="Turn on again" accessibilityLabel={`Turn on the alert for ${about} again`} disabled={busy}
            onPress={() => act(async () => refused[await turnOnAlert(alert.id)])} />
        )}
        <StockButton label="Edit" accessibilityLabel={`Edit the alert for ${about}`} disabled={busy} onPress={() => setEditing(true)} />
        <StockButton label="Remove" accessibilityLabel={`Remove the alert for ${about}`} disabled={busy}
          onPress={() => act(async () => { await removeAlert(alert.id); return ''; })} />
      </View>
      {message !== '' && <Text variant="secondary" accessibilityRole="alert">{message}</Text>}
      {editing && <AlertEditor code={alert.code} alert={alert} onDone={() => setEditing(false)} />}
    </View>
  );
}
