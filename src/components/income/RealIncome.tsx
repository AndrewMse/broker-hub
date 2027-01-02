import { View } from 'react-native';
import { brokerInfo } from '@/brokers/info';
import { Section } from '@/components/Section';
import { Stat, StatGrid } from '@/components/Stat';
import { Text } from '@/components/Text';
import type { RealIncome as Income } from '@/income/income';
import { dataDate, price, shortDate } from '@/lib/format';
import { space } from '@/theme/tokens';
import { AfterLines, Note, Notes, Row, signed, total } from './parts';

const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const partial = 'Partial: only the known results';

/** Option income from your own trades. */
export function RealIncome({ income }: { income: Income }) {
  const c = income.currency;
  if (income.empty) {
    return (
      <View style={{ gap: space.m }}>
        <Text align="center" style={{ paddingTop: space.xl }}>
          No option trades to show.
        </Text>
        <Notes lines={[...income.notes, income.from && `Your trade history starts on ${shortDate(income.from, true)}.`]} />
      </View>
    );
  }
  const assigned = income.stocks.some((s) => s.broker === 'ibkr');
  return (
    <>
      <StatGrid>
        <Stat label="This month" value={total(income.thisMonth, c)} note={income.partial.thisMonth ? partial : undefined} />
        <Stat label="This year" value={total(income.thisYear, c)} note={income.partial.thisYear ? partial : undefined} />
        <Stat label="Last 12 months" value={total(income.last12m, c)} note={income.partial.last12m ? partial : undefined} />
      </StatGrid>

      <Notes
        warn
        lines={[
          income.from === null && 'There are no trades on record yet, so income isn’t known.',
          ...income.unconverted.map((u) => `Not in these totals, no exchange rate: ${signed(u.amount, u.currency)} in the last 12 months.`),
          income.unknownResults > 0 &&
            `Not complete: the broker gives no result for ${income.unknownResults === 1 ? '1 option trade' : `${income.unknownResults} option trades`}.`,
          income.feeUnknown && 'Some fees aren’t known, so these figures may be before fees.',
        ]}
      />

      {income.open.length > 0 && (
        <Section title="Sold options still open">
          {income.open.map((o, i) => (
            <Row key={`${o.broker}:${o.id}`} first={i === 0}>
              <Text weight="semibold">{o.name}</Text>
              <Text variant="secondary">
                {brokerInfo[o.broker].name} · {o.contracts} {o.right}{o.contracts === 1 ? '' : 's'} at {price(o.strike, o.currency)}, expiring {shortDate(o.expiry, true)}
              </Text>
              <Text variant="secondary">You received {total(o.received, o.currency, false)}. You keep all of it if this ends unused.</Text>
              <Text variant="secondary">
                Buying it back would cost about {total(o.backCost, o.currency, false)}
                {o.markOn ? `, at the price of ${dataDate(o.markOn)}` : ''}.
              </Text>
              {o.received !== null && o.backCost !== null && (
                <Text variant="secondary" weight="medium" tone={o.received >= o.backCost ? 'gain' : 'loss'}>
                  Closing it now would leave you {total(o.received - o.backCost, o.currency)}
                </Text>
              )}
            </Row>
          ))}
        </Section>
      )}

      {income.months.length > 0 && (
        <Section title="By month">
          {[...income.months].reverse().map((m, i) => (
            <Row key={m.month} first={i === 0}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.m }}>
                <Text variant="secondary">{monthName(m.month)}</Text>
                <Text variant="secondary" weight="medium" tone={m.total === null || m.total === 0 ? 'ink' : m.total > 0 ? 'gain' : 'loss'}>
                  {total(m.total, c)}
                </Text>
              </View>
              {m.partial && <Note warn>{partial}</Note>}
            </Row>
          ))}
        </Section>
      )}

      <Section title="By stock">
        {income.stocks.map((s, i) => (
          <Row key={s.key} first={i === 0}>
            <Text weight="semibold">{s.name || 'Stock not known'}</Text>
            <Text variant="secondary">
              {brokerInfo[s.broker].name} ·{' '}
              {s.income === null && !s.unknownResults ? 'no closed options on record' : `option income on record ${total(s.income, s.currency)}`}
            </Text>
            {s.unknownResults > 0 && <Note warn>Not complete: some results aren’t given by the broker.</Note>}
            {s.feeUnknown && <Note warn>Some fees aren’t known.</Note>}
            {s.after && <AfterLines after={s.after} currency={s.currency} />}
          </Row>
        ))}
      </Section>

      <Notes
        lines={[
          'Income counts options once they are closed, bought back or expired, after fees. Options you bought count too.',
          `Totals are in ${c} at today’s exchange rates; each stock is in its own currency.`,
          assigned && 'When an option is assigned, Interactive Brokers adds its money to the price of the shares, so it isn’t counted again as income.',
          income.from && `Your trade history starts on ${shortDate(income.from, true)}. Anything earlier isn’t here.`,
          income.asOf && `Data up to ${dataDate(income.asOf)}.`,
          ...income.notes,
        ]}
      />
    </>
  );
}
