import { useState } from 'react';
import { Modal, ScrollView, TextInput, View } from 'react-native';
import { Loading } from '@/components/States';
import { StockButton } from '@/components/stock/StockControls';
import { SwitchTabs } from '@/components/SwitchTabs';
import { Text } from '@/components/Text';
import { price, shortDate } from '@/lib/format';
import { readPositiveNumber, type ConfirmedNumber } from '@/logic/numbers';
import { crosses, decide, editedAlert, isOldFor, priceDate, type PriceAlert } from '@/price-alerts/model';
import { newAlertId, saveAlert } from '@/price-alerts/store';
import { useStockFacts } from '@/price-alerts/use-facts';
import type { StockFacts } from '@/prices/types';
import { color, font, radius, space } from '@/theme/tokens';

const directions = ['At or above', 'At or below'] as const;

function Form({ code, alert, facts, currency, onDone }: { code: string; alert?: PriceAlert; facts: StockFacts; currency: string; onDone: () => void }) {
  // As it was when the sheet opened: a check can change it while this is open
  const [before] = useState(alert);
  // An old price from before a split would only mislead
  const shown = before && (before.status.is === 'on' || before.status.is === 'reached') ? String(before.price) : '';
  const [text, setText] = useState(shown);
  const [direction, setDirection] = useState<(typeof directions)[number]>(before?.direction === 'below' ? 'At or below' : 'At or above');
  // The saved price is never asked about, even when it could be read two ways
  const [confirmed, setConfirmed] = useState<ConfirmedNumber | null>(shown ? { forText: shown, value: before!.price } : null);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [now] = useState(() => Date.now());
  const typed = readPositiveNumber(text, 'The price', confirmed);
  const way = direction === 'At or above' ? 'above' : 'below';
  const old = isOldFor(facts, now);
  const unchanged = before?.status.is === 'on' && typed.ok && typed.value === before.price && way === before.direction;
  const splitSince = unchanged && decide(before, facts, now)?.status.is === 'split';

  async function save() {
    if (!typed.ok) return setMessage(typed.message);
    if (typed.value >= 1e9) return setMessage('The price is too large.');
    setSaving(true);
    setMessage('');
    try {
      const next = editedAlert(before, { id: before?.id ?? newAlertId(), code, direction: way, price: typed.value }, facts, now);
      if (next === 'unchanged') return onDone();
      if (next === 'reached') {
        setMessage('This alert has already been reached. Close this and use Turn on again, or choose another price.');
        return setSaving(false);
      }
      if (next === 'oldPrice') {
        setMessage('The latest price from Yahoo is old, so the change wasn’t saved. Try again later.');
        return setSaving(false);
      }
      const saved = await saveAlert(next);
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
      <SwitchTabs options={directions} value={direction} onChange={setDirection} accessibilityLabel="Direction" />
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
      {typed.ok && text !== shown && confirmed?.forText === text.trim() && <Text variant="secondary">Read as {price(typed.value, currency)}.</Text>}
      {splitSince ? <Text variant="secondary">{code} has split its shares since you chose this price, so leaving it unchanged cancels the alert.</Text>
        : old ? <Text variant="secondary">
          {before ? 'This price is old, so a new price or direction can’t be saved yet.' : 'This price is old, so the alert won’t be compared until there is a newer one.'}
        </Text>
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
