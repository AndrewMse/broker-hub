import { useState } from 'react';
import { View } from 'react-native';
import { Choice, Choices, dollars, NumberField, useNumberField } from '@/components/find/Controls';
import { Text } from '@/components/Text';
import { strikes } from '@/find/calculations';
import { useFindFacts } from '@/find/queries';
import { dataDate } from '@/lib/format';
import { moneyText } from '@/practice/instruments';
import type { Preview } from '@/practice';
import type { Right } from '@/logic/options';
import { space } from '@/theme/tokens';
import { Action, Card } from './ui';
import { priceText } from './words';

/** "10:45, 31 Dec 2026", on the phone's own clock */
export const momentText = (iso: string) =>
  `${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, ${dataDate(iso)}`;

/** The stock's name and latest price, or why there is none. */
export function StockLine({ symbol }: { symbol: string }) {
  const [query] = useFindFacts([symbol]);
  const facts = query?.data;
  return (
    <Card>
      <Text variant="title" accessibilityRole="header">
        {symbol}
        {facts && facts.listing.name !== symbol ? ` · ${facts.listing.name}` : ''}
      </Text>
      {query?.isPending && <Text variant="secondary">Looking up the price…</Text>}
      {facts && <Text variant="secondary">{`Share price ${priceText(facts.price)} · ${momentText(facts.at)}`}</Text>}
      {query?.isError && (
        <>
          <Text variant="secondary">{`${query.error.message} The price is unknown.`}</Text>
          <Action second label="Try again" onPress={() => void query.refetch()} />
        </>
      )}
    </Card>
  );
}

/** Suggested prices around today's, or one typed in. `usual` is used while nothing else is chosen. */
export function useStrike(usual: number | null) {
  const [picked, setPicked] = useState<number | null>(null);
  const typed = useNumberField('', 0.01);
  const value = typed.empty ? (picked ?? usual) : typed.value;
  return {
    value,
    typed,
    pick(strike: number) {
      typed.setText('');
      setPicked(strike);
    },
  };
}

export function StrikeChoice({ symbol, right, strike, onChange }: { symbol: string; right: Right; strike: ReturnType<typeof useStrike>; onChange: () => void }) {
  const [query] = useFindFacts([symbol]);
  const list = query?.data ? strikes(right, query.data.price) : [];
  return (
    <View style={{ gap: space.s }}>
      <Text weight="semibold">Price you agree on, per share</Text>
      <Text variant="secondary" tone="inkMuted">
        {right === 'put' ? 'The price to buy the shares at (the strike).' : 'The price to sell the shares at (the strike).'}
      </Text>
      <Choices>
        {list.map((n) => (
          <Choice key={n} selected={strike.value === n} onPress={() => { strike.pick(n); onChange(); }}>
            {dollars(n)}
          </Choice>
        ))}
      </Choices>
      <NumberField
        label="Or type it"
        field={{ ...strike.typed, setText: (text) => { strike.typed.setText(text); onChange(); }, confirm: (n) => { strike.typed.confirm(n); onChange(); } }}
        fallback={strike.value === null ? 'Choose one above or type your own.' : `Using ${priceText(strike.value)}.`}
      />
    </View>
  );
}

/** What the order does to the money and shares held back. */
export function moneyLines(preview: Preview) {
  const after = (now: number, then: number | null) => (then === null ? 'Unknown' : `${moneyText(now)} → ${moneyText(then)}`);
  return {
    setAside: preview.setAside > 0 || (preview.setAsideAfter ?? 0) > 0 ? after(preview.setAside, preview.setAsideAfter) : null,
    free: after(Math.max(0, preview.freeCash), preview.freeCashAfter === null ? null : Math.max(0, preview.freeCashAfter)),
  };
}
