import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/Text';
import type { AfterOptions } from '@/income/income';
import { money, price, shortDate, unknown } from '@/lib/format';
import { color, flagPalette, space } from '@/theme/tokens';

/** One entry of a panel, read by a screen reader as one thing. */
export function Row({ first, children }: { first: boolean; children: ReactNode }) {
  return (
    <View accessible style={{ gap: 3, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: color.line }}>
      {children}
    </View>
  );
}

export function Note({ children, warn }: { children: ReactNode; warn?: boolean }) {
  return (
    <Text variant="secondary" tone={warn ? flagPalette.warn.fg : 'inkMuted'}>
      {children}
    </Text>
  );
}

export function Notes({ lines, warn }: { lines: (string | false | null)[]; warn?: boolean }) {
  const list = lines.filter((line): line is string => !!line);
  if (!list.length) return null;
  return (
    <View style={{ gap: space.s }}>
      {list.map((line, i) => (
        <Note key={`${i}:${line}`} warn={warn}>{line}</Note>
      ))}
    </View>
  );
}

export const inStock = (value: number | null, currency: string) => (value === null ? unknown : price(value, currency));
/** The plus is added by hand: the iPhone ignores the option that asks for it */
// The joiner keeps the sign and the amount on one line
export const signed = (value: number, currency: string, decimals?: number) => `${value > 0 ? '+\u2060' : ''}${money(value, currency, { decimals }).replace('-', '-\u2060')}`;
export const total = (value: number | null, currency: string, sign = true) => (value === null ? unknown : sign ? signed(value, currency) : money(value, currency));

/** What the shares cost once option income is taken off. */
export function AfterLines({ after, currency }: { after: AfterOptions; currency: string }) {
  return (
    <>
      <Text variant="secondary">You paid {inStock(after.paid, currency)} a share</Text>
      <Text variant="secondary" weight="semibold">
        After option income: {inStock(after.after, currency)} a share
      </Text>
      {after.since !== null && after.income !== null && (
        <Note>
          Option income of {total(after.income, currency)} since {shortDate(after.since, true)}, when the oldest of these shares were bought.
        </Note>
      )}
      {after.missing.length > 0 && (
        <>
          <Note warn>Not a complete figure.</Note>
          <Notes warn lines={after.missing} />
        </>
      )}
    </>
  );
}
