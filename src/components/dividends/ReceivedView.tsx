import { View } from 'react-native';
import { brokerInfo } from '@/brokers/info';
import { Note, Notes, Row } from '@/components/income/parts';
import { go, LinkRow } from '@/components/practice/ui';
import { Section } from '@/components/Section';
import { Text } from '@/components/Text';
import type { Currency } from '@/api/types';
import { money, moneyOrUnknown, shortDate } from '@/lib/format';
import { space } from '@/theme/tokens';
import type { Figure, Month, Received } from '../../dividends/received';

const monthName = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

const heldWords: Record<Month['held'], string | null> = {
  whole: null,
  soFar: 'So far this month',
  part: 'Only part of this month is in the saved history',
  none: 'Not in the saved history',
};

const beforeTax = (f: Figure, c: Currency) =>
  f.amounts && `${money(f.amounts.gross, c)} before tax, ${money(f.amounts.withheld, c)} withheld abroad`;

/** A name, then what arrived after tax, then what it was before. */
function Lines({ label, figure, currency, strong }: { label: string; figure: Figure; currency: Currency; strong?: boolean }) {
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: space.m }}>
        <Text variant="secondary">{label}</Text>
        <Text variant={strong ? 'title' : 'secondary'} weight="semibold">
          {moneyOrUnknown(figure.amounts?.net ?? null, currency)}
        </Text>
      </View>
      {!!(figure.amounts?.gross || figure.amounts?.withheld) && <Note>{beforeTax(figure, currency)}</Note>}
    </>
  );
}

export function ReceivedView({ received: r, currency }: { received: Received; currency: Currency }) {
  const nothing = r.until === null && !r.thisYear.amounts && !r.last12m.amounts && !r.stocks.length;
  const etoro = r.typed.length > 0 || r.hasEtoro;
  const typed = r.typedAccounts.map((b) => brokerInfo[b].name);
  return (
    <>
      <Section title="Received">
        {nothing ? (
          <Row first>
            <Text variant="title" weight="semibold">Unknown</Text>
            <Note>The saved history holds no dividends from Interactive Brokers yet. Connect it under Brokers, or add a statement under Tax.</Note>
          </Row>
        ) : (
          <>
            <Row first>
              <Lines label="This year" figure={r.thisYear} currency={currency} strong />
              {r.thisYear.partial && <Note warn>Not complete.</Note>}
            </Row>
            <Row first={false}>
              <Lines label="Last 12 months" figure={r.last12m} currency={currency} strong />
              {r.last12m.partial && <Note warn>Not complete.</Note>}
            </Row>
          </>
        )}
      </Section>
      <Notes
        warn
        lines={[
          r.toCheck && 'Not complete: some payments need a check, as the reports of them don’t fit together. See Tax.',
          ...r.unconverted.map((u) => `Not in these figures, no exchange rate: ${Math.abs(u.gross) < 0.005 ? `a tax correction in ${u.currency}` : `${money(u.gross, u.currency)} before tax`}.`),
        ]}
      />
      <Notes
        lines={[
          !nothing && 'The large figures are after tax withheld abroad.',
          !nothing && `These are the payments Interactive Brokers reports${r.until ? `, up to ${shortDate(r.until, true)}` : ''}.`,
          typed.length > 0 && `Typed-in accounts (${typed.join(', ')}) have no received payments here.`,
        ]}
      />

      {!nothing && (
        <Section title="By month">
          {r.months.map((m, i) => {
            // A payment can be saved for a month the history doesn't hold
            const outside = m.held === 'none' && (!!m.amounts || !!m.noRate);
            return (
              <Row key={m.month} first={i === 0}>
                <Lines label={monthName(m.month)} figure={m} currency={currency} />
                {!outside && heldWords[m.held] && <Note warn={m.held === 'part'}>{heldWords[m.held]}</Note>}
                {m.noRate && <Note warn>No exchange rate</Note>}
                {(outside || (m.partial && m.held !== 'part')) && <Note warn>Not complete.</Note>}
              </Row>
            );
          })}
        </Section>
      )}

      {r.stocks.length > 0 && (
        <Section title="By stock, last 12 months">
          {r.stocks.map((s, i) => (
            <Row key={s.key} first={i === 0}>
              <Lines label={s.name} figure={s.last12m} currency={currency} />
              <Note>This year: {moneyOrUnknown(s.thisYear.amounts?.net ?? null, currency)} after tax</Note>
              {s.last12m.noRate && <Note warn>No exchange rate</Note>}
              {s.last12m.partial && <Note warn>Not complete.</Note>}
            </Row>
          ))}
        </Section>
      )}

      {etoro && (
        <View style={{ gap: space.m }}>
          <Section title="eToro">
            <Row first>
              <Note>eToro’s connection doesn’t report dividends, so none are in the figures above.</Note>
            </Row>
            {r.typed.map((t) => (
              <Row key={t.year} first={false}>
                <Lines label={`Typed in for ${t.year}`} figure={t} currency={currency} />
                {t.noRate && <Note warn>No exchange rate</Note>}
                {t.partial && <Note warn>Not complete: no exchange rate for some of it.</Note>}
              </Row>
            ))}
          </Section>
          <LinkRow label="Type in eToro dividends" note="They are kept with your tax figures." onPress={() => go('/tax/entries?section=dividends')} />
        </View>
      )}
    </>
  );
}
