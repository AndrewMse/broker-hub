import { useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import type { ReactNode } from 'react';
import { Text } from '@/components/Text';
import { readNumber } from '@/logic/numbers';
import type { ConfirmedNumber } from '@/logic/numbers';
import { color, font, radius, space } from '@/theme/tokens';
import { shortDate, price } from '@/lib/format';
import type { StockFacts } from '@/prices/types';

export const unsupported = 'Find supports US shares and funds priced in dollars, with 100 shares per contract.';
export const noHistory = 'There isn’t enough usable price history from the past year to estimate option prices.';
export const nothing = 'under $0.01';
export const nextToNothing = 'There is next to nothing to earn at this price.';
export const dollars = (value: number | null) => value === null ? 'Unknown' : price(value, 'USD');
export const fraction = (value: number) => value > 0 && value < 0.0005 ? 'under 0.1%' : `${(value * 100).toFixed(1)}%`;
export const stack = { gap: space.m };

export function Choice({ children, onPress, selected }: { children: ReactNode; onPress: () => void; selected?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: space.m, paddingVertical: space.s,
        borderRadius: radius.control, borderWidth: 1, borderColor: selected ? color.accent : color.line,
        backgroundColor: selected ? color.accentSoft : color.surface }}>
      <Text>{children}</Text>
    </Pressable>
  );
}

export function Choices({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.s }}>{children}</View>;
}

export function Field({ label, value, onChange, numeric = false }: {
  label: string; value: string; onChange: (value: string) => void; numeric?: boolean;
}) {
  return (
    <View style={{ gap: space.xs }}>
      <Text>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={onChange}
        autoCapitalize="none" autoCorrect={false} keyboardType={numeric ? 'decimal-pad' : 'default'}
        style={{ minHeight: 44, borderRadius: radius.control, padding: space.m, color: color.ink,
          backgroundColor: color.surface, borderColor: color.line, borderWidth: 1, fontFamily: font.regular, fontSize: 16 }} />
    </View>
  );
}

export function useNumberField(initial = '', minimum = 0, whole = false) {
  const [text, setText] = useState(initial);
  const [confirmed, setConfirmed] = useState<ConfirmedNumber | null>(null);
  const parsed = readNumber(text, confirmed);
  const valid = parsed.status === 'ok' && parsed.value >= minimum && (!whole || Number.isSafeInteger(parsed.value));
  return {
    text, value: valid ? parsed.value : null, empty: parsed.status === 'empty',
    choices: parsed.status === 'ambiguous' ? parsed.choices : [],
    invalid: parsed.status === 'invalid' || (parsed.status === 'ok' && !valid),
    setText: (raw: string) => { setText(raw); setConfirmed(null); },
    confirm: (value: number) => setConfirmed({ forText: text.trim(), value }),
  };
}

export function NumberField({ label, field, fallback }: {
  label: string; field: ReturnType<typeof useNumberField>; fallback?: string;
}) {
  return (
    <View style={stack}>
      <Field label={label} value={field.text} onChange={field.setText} numeric />
      {field.empty && fallback && <Text variant="secondary">{fallback}</Text>}
      {/* Only when it was read as something other than what is in the box, as with a decimal comma */}
      {field.value !== null && field.text.trim() !== String(field.value) && <Text variant="secondary">Read as {field.value}</Text>}
      {field.invalid && <Text accessibilityRole="alert">Enter a valid number for this field.</Text>}
      {field.choices.length > 0 && (
        <View style={stack}>
          <Text>Which number did you mean?</Text>
          <Choices>{field.choices.map((n) => <Choice key={n} onPress={() => field.confirm(n)}>{String(n)}</Choice>)}</Choices>
        </View>
      )}
    </View>
  );
}

export function Expiry({ dates, value, onChange }: { dates: string[]; value: string; onChange: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!dates.length) return <Text>No later dates in the calendar.</Text>;
  return (
    <View style={stack}>
      <Choice selected={open} onPress={() => setOpen(!open)}>Expiry · {shortDate(value, true)} {open ? '▴' : '▾'}</Choice>
      {open && <Choices>{dates.map((date) =>
        <Choice key={date} selected={date === value} onPress={() => { onChange(date); setOpen(false); }}>{shortDate(date, true)}</Choice>,
      )}</Choices>}
    </View>
  );
}

export function Events({ facts, today, expiry }: { facts: StockFacts; today: string; expiry: string }) {
  const crosses = (date: string) => date >= today && date <= expiry;
  return (
    <>
      {facts.dividendNextGuess && crosses(facts.dividendNextGuess) &&
        <Text>Dividend expected around {shortDate(facts.dividendNextGuess, true)}.</Text>}
      {facts.splits.filter((split) => crosses(split.date)).map((split) =>
        <Text key={split.date}>A share split on {shortDate(split.date, true)} falls before or on expiry. Check the contract details with your broker.</Text>,
      )}
    </>
  );
}
