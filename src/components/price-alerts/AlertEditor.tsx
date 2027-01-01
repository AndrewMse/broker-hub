import { useState } from 'react';
import { Modal, ScrollView, TextInput, View } from 'react-native';
import { Loading } from '@/components/States';
import { StockButton, StockTabs } from '@/components/stock/StockControls';
import { Text } from '@/components/Text';
import { price, shortDate } from '@/lib/format';
import { readPositiveNumber, type ConfirmedNumber } from '@/logic/numbers';
import { crosses, isOldFor, priceDate, type PriceAlert } from '@/price-alerts/model';
import { newAlertId, saveAlert } from '@/price-alerts/store';
import { useStockFacts } from '@/price-alerts/use-facts';
import type { StockFacts } from '@/prices/types';
import { color, font, radius, space } from '@/theme/tokens';

const directions = ['At or above', 'At or below'] as const;

function Form({ code, alert, facts, currency, onDone }: { code: string; alert?: PriceAlert; facts: StockFacts; currency: string; onDone: () => void }) {
  // An old price from before a split would only mislead
  const [text, setText] = useState(alert && (alert.status.is === 'on' || alert.status.is === 'reached') ? String(alert.price) : '');
  const [direction, setDirection] = useState<(typeof directions)[number]>(alert?.direction === 'below' ? 'At or below' : 'At or above');
  const [confirmed, setConfirmed] = useState<ConfirmedNumber | null>(null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [now] = useState(() => Date.now());
  const typed = readPositiveNumber(text, 'The price', confirmed);
  const way = direction === 'At or above' ? 'above' : 'below';
  const old = isOldFor(facts, now);

  async function save() {
    if (!typed.ok) return setMessage(typed.message);
    if (typed.value >= 1e9) return setMessage('The price is too large.');
    setSaving(true);
    setMessage('');
    try {
      const saved = await saveAlert({
        id: alert?.id ?? newAlertId(),
        code,
        name: facts.listing.name.slice(0, 200) || code,
        currency,
        direction: way,
        price: typed.value,
        basis: priceDate(facts),
        until: alert && alert.price === typed.value && alert.direction === way ? alert.until : null,
        status: { is: 'on' },
      });
      if (saved) return onDone();
      setMessage('You already have an alert for this price.');
    } catch (error) {
      setMessage(error instanceof Error && error.message ? error.message : 'Couldn’t save the alert.');
    }
    setSaving(false);
  }

  return (
    <View style={{ gap: space.m }}>
      <Text variant="secondary" tone="inkMuted">
        {code} is {price(facts.price, currency)}, priced {shortDate(priceDate(facts), true)}.
      </Text>
      <StockTabs options={directions} value={direction} onChange={setDirection} />
      <View style={{ gap: space.xs }}>
        <Text variant="secondary">Price in {currency}</Text>
        <TextInput
          value={text} onChangeText={(next) => { setText(next); setMessage(''); }} keyboardType="decimal-pad" autoFocus
          accessibilityLabel={`Price in ${currency}`} maxLength={20}
          style={{ minHeight: 44, paddingHorizontal: space.m, paddingVertical: space.s, borderWidth: 1, borderColor: color.line,
            borderRadius: radius.control, backgroundColor: color.surface, fontFamily: font.regular, fontSize: 18, color: color.ink }}
        />
      </View>
      {!typed.ok && typed.reason === 'ambiguous' && (
        <View style={{ gap: space.s }}>
          <Text variant="secondary">Which did you mean?</Text>
          {typed.choices!.map((choice) => (
            <StockButton key={choice} label={price(choice, currency)} onPress={() => setConfirmed({ forText: text.trim(), value: choice })} />
          ))}
        </View>
      )}
      {typed.ok && confirmed?.forText === text.trim() && <Text variant="secondary">Read as {price(typed.value, currency)}.</Text>}
      {old ? <Text variant="secondary">This price is old, so the alert won’t be compared until there is a newer one.</Text>
        : typed.ok && crosses(way, typed.value, facts.price) && (
          <Text variant="secondary">The price is already there, so this alert will go off straight away.</Text>
        )}
      {message !== '' && <Text variant="secondary" tone="loss" accessibilityRole="alert">{message}</Text>}
      <StockButton label="Save alert" disabled={saving} onPress={save} />
    </View>
  );
}

/** A sheet of its own, so the keyboard never covers what is being typed. */
export function AlertEditor({ code, alert, onDone }: { code: string; alert?: PriceAlert; onDone: () => void }) {
  const facts = useStockFacts(code);
  const currency = facts.data?.listing.currency;
  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onDone}>
      <ScrollView
        style={{ backgroundColor: color.canvas }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ padding: space.gutter, paddingTop: space.xl, paddingBottom: space.xxl, gap: space.m }}
      >
        <Text variant="title" accessibilityRole="header">{alert ? `Change alert for ${code}` : `New alert for ${code}`}</Text>
        {facts.data && currency ? <Form code={code} alert={alert} facts={facts.data} currency={currency} onDone={onDone} />
          : facts.isPending ? <Loading /> : (
            <>
              <Text accessibilityRole="alert">An alert needs today’s price. {facts.error?.message ?? 'Yahoo didn’t send one.'}</Text>
              <StockButton label="Try again" onPress={() => facts.refetch()} />
            </>
          )}
        <StockButton label="Cancel" onPress={onDone} />
      </ScrollView>
    </Modal>
  );
}
