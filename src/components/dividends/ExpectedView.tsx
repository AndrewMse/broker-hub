import { View } from 'react-native';
import type { Currency } from '@/api/types';
import { Note, Notes, Row } from '@/components/income/parts';
import { Section } from '@/components/Section';
import { Text } from '@/components/Text';
import { money, moneyOrUnknown, number, price } from '@/lib/format';
import { space } from '@/theme/tokens';
import type { Expected, Why } from '../../dividends/expected';

const reasons: Record<Why, string> = {
  none: 'no payments found in the last 12 months',
  noHistory: 'no payment history found',
  failed: 'its payments couldn’t be looked up just now',
  noCode: 'no price code, so its payments can’t be looked up',
  currency: 'the payment history is in another currency',
  rate: 'no exchange rate',
  notShares: 'payments aren’t worked out for this kind of holding',
};

const share = (fraction: number) => `${(fraction * 100).toFixed(1)}%`;

export function ExpectedView({ expected: e, currency }: { expected: Expected; currency: Currency }) {
  const against = e.against;
  return (
    <>
      <Section title="Next 12 months">
        <Row first>
          {!e.holds ? (
            <Text variant="secondary">You hold no shares or funds that could be estimated.</Text>
          ) : (
            <>
              <Text variant="title" weight="semibold">{moneyOrUnknown(e.total, currency)}</Text>
              <Text variant="secondary">An estimate, before tax: it assumes the shares you hold now are paid the same as in the last 12 months, one-off payments included.</Text>
              {against && (
                <Text variant="secondary" weight="medium">
                  {share(against.fraction)} of what {against.stocks === 1 ? 'that stock is' : 'those stocks are'} worth today ({money(against.value, currency)}).
                </Text>
              )}
              {e.total !== null && !against && <Note>What these stocks are worth today isn’t known, so no percentage is shown.</Note>}
              {against && against.stocks < e.payers.length && <Note warn>The percentage leaves out stocks whose value today isn’t known.</Note>}
              {e.total !== null && e.leftOut.length > 0 && <Note warn>Not complete: some stocks are left out, listed below.</Note>}
            </>
          )}
        </Row>
        {e.payers.map((p) => (
          <Row key={p.code} first={false}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.m }}>
              <Text variant="secondary" style={{ flexShrink: 1 }}>{p.name}</Text>
              <Text variant="secondary" weight="semibold">{money(p.amount, currency)}</Text>
            </View>
            <Note>
              {number(p.shares, 4)} share{p.shares === 1 ? '' : 's'}, {price(p.perShare, p.currency)} a share in the last 12 months
            </Note>
            <Note>{p.value !== null && p.value > 0 ? `${share(p.amount / p.value)} of its value today` : 'Its value today isn’t known'}</Note>
          </Row>
        ))}
      </Section>

      {e.leftOut.length > 0 && (
        <Section title="Left out">
          {e.leftOut.map((l, i) => (
            <Row key={`${l.name}:${l.why}:${i}`} first={i === 0}>
              <Text variant="secondary">{l.name}</Text>
              <Note>{reasons[l.why].replace(/^./, (c) => c.toUpperCase())}</Note>
            </Row>
          ))}
        </Section>
      )}

      <Notes
        lines={[
          e.cfds.length > 0 && `Not counted, held as CFDs: ${e.cfds.join(', ')}.`,
          e.shorts.length > 0 && `Not counted, sold short: ${e.shorts.join(', ')}.`,
        ]}
      />
    </>
  );
}
