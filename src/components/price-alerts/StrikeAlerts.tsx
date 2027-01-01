import { useState } from 'react';
import { View } from 'react-native';
import { useBookAccounts } from '@/api/queries';
import { StockButton } from '@/components/stock/StockControls';
import { Text } from '@/components/Text';
import { covered, strikeAlert, strikesFrom, type PriceAlert } from '@/price-alerts/model';
import { addAlerts, newAlertId } from '@/price-alerts/store';
import { prices } from '@/prices';
import { askYahoo } from '@/prices/pace';
import { space } from '@/theme/tokens';

const today = () => {
  const now = new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

/** One tap for every sold option's strike. Only for real accounts. */
export function StrikeAlerts({ alerts }: { alerts: PriceAlert[] }) {
  const accounts = useBookAccounts();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const missing = strikesFrom(accounts.data ?? [], today()).filter((strike) => !covered(alerts, strike));

  async function add() {
    setBusy(true);
    setMessage('');
    const made: PriceAlert[] = [];
    const noPrice = new Set<string>();
    const split = new Set<string>();
    try {
      for (const strike of missing) {
        const facts = await askYahoo(() => prices.facts(strike.code));
        const result = facts.ok ? strikeAlert(strike, facts.value, newAlertId(), Date.now()) : 'noPrice';
        if (result === 'noPrice') noPrice.add(strike.code);
        else if (result === 'split') split.add(strike.code);
        else made.push(result);
      }
      const added = await addAlerts(made);
      setMessage([
        added ? `Added ${added} ${added === 1 ? 'alert' : 'alerts'}.` : '',
        noPrice.size ? `No current price for ${[...noPrice].join(', ')}, so not added.` : '',
        split.size ? `${[...split].join(', ')} split its shares after your holdings were read. Update them first.` : '',
      ].filter(Boolean).join(' '));
    } catch {
      setMessage('Couldn’t add the alerts.');
    }
    setBusy(false);
  }

  if (!missing.length && !message) return null;
  return (
    <View style={{ gap: space.s }}>
      {missing.length > 0 && (
        <StockButton label={busy ? 'Adding…' : `Add alerts for your sold options (${missing.length})`} disabled={busy} onPress={add} />
      )}
      {message !== '' && <Text variant="secondary" accessibilityRole="alert">{message}</Text>}
    </View>
  );
}
