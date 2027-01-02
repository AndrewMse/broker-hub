import { useState } from 'react';
import { View } from 'react-native';
import { brokerInfo } from '@/brokers/info';
import { Choice, Choices, NumberField, useNumberField } from '@/components/find/Controls';
import { Note, Notes, Row, signed } from '@/components/income/parts';
import { Section } from '@/components/Section';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { useHoldingsMarket } from '@/income/queries';
import { money, moneyOrUnknown, number, percent, price, shortDate } from '@/lib/format';
import { space } from '@/theme/tokens';
import { moveFrom, stressOf, type PastOption, type Still, type StillPosition, type Stress } from '@/whatif/stress';

const ready = [-0.05, -0.1, -0.2, 0.1];
const why: Record<Still, string> = {
  noEstimate: 'not enough price history to estimate it',
  expired: 'past its expiry date',
  noBrokerPrice: 'the broker gives no price',
};

function stillLine({ name, why: reason, short }: StillPosition) {
  const line = `${name} is in the total but not moved: ${why[reason]}. The change above leaves it out.`;
  if (!short) return line;
  const using = money(short.using, short.currency);
  const counted = money(short.counted, short.currency);
  return short.sold
    ? `${line} After this move, buying it back would cost at least ${using}, but the total counts ${counted}.`
    : `${line} After this move, it would be worth at least ${using}, but the total counts ${counted}.`;
}
const shown = 5;

/** "What if the market falls?", for your own accounts. */
export function WhatIf() {
  const data = useHoldingsMarket();
  const [picked, setPicked] = useState<number | 'other'>(-0.1);
  const [fall, setFall] = useState(true);
  const typed = useNumberField();
  const [only, setOnly] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);

  const move = picked === 'other' ? moveFrom(typed.value, fall) : picked;
  const d = data.data;
  // The chosen stock may have gone since it was chosen
  const known = d ? stressOf(d.accounts, d.currency, d.market, d.at, 0, null).choices : [];
  const chosen = known.find((c) => c.key === only) ?? null;
  const result = d && move !== null ? stressOf(d.accounts, d.currency, d.market, d.at, move, chosen?.key ?? null) : null;

  return (
    <Section title="What if the market falls?" bare>
      <View style={{ gap: space.m }}>
        <Choices>
          {ready.map((m) => (
            <Choice key={m} selected={picked === m} onPress={() => setPicked(m)}>
              {percent(m, 0)}
            </Choice>
          ))}
          <Choice selected={picked === 'other'} onPress={() => setPicked('other')}>Other</Choice>
        </Choices>
        {picked === 'other' && (
          <>
            <Choices>
              <Choice selected={fall} onPress={() => setFall(true)}>Fall</Choice>
              <Choice selected={!fall} onPress={() => setFall(false)}>Rise</Choice>
            </Choices>
            <NumberField label={`${fall ? 'Fall' : 'Rise'} in percent`} field={typed} fallback="Type a number, for example 15." />
            {typed.value !== null && move === null && (
              <Text accessibilityRole="alert">{fall ? 'A fall can be up to 99%.' : 'A rise can be up to 500%.'}</Text>
            )}
          </>
        )}

        {data.isPending && <Loading />}
        {data.isError && <LoadError what="your holdings" error={data.error} onRetry={() => data.refetch()} />}

        {d && (
          <>
            <Choice selected={choosing} onPress={() => setChoosing(!choosing)}>
              Moves: {chosen ? chosen.name : 'everything'} {choosing ? '▴' : '▾'}
            </Choice>
            {choosing && (
              <Choices>
                {[{ key: null, name: 'Everything' }, ...known].map((c) => (
                  <Choice key={c.key ?? 'all'} selected={(chosen?.key ?? null) === c.key} onPress={() => { setOnly(c.key); setChoosing(false); }}>
                    {c.name}
                  </Choice>
                ))}
              </Choices>
            )}
            <Note>
              {chosen
                ? `Only ${chosen.name} moves, by this percentage. Everything else stays where it is.`
                : 'Everything moves by the same percentage, funds and crypto included. Real stocks don’t all follow the market this way. Cash stays the same.'}
              {' '}Options are estimated again for this same moment.
            </Note>
            {d.market.unreached && <Note warn>Some market prices couldn’t be reached, so broker prices are used where there are any.</Note>}
            {result && <Result result={result} move={move!} />}
          </>
        )}
      </View>
    </Section>
  );
}

function Result({ result: r, move }: { result: Stress; move: number }) {
  const [all, setAll] = useState(false);
  const c = r.currency;
  const biggest = all ? r.biggest : r.biggest.slice(0, shown);
  const puts = r.past.filter((p) => p.right === 'put');
  const changeTone = r.change === null || r.change === 0 ? 'ink' : r.change > 0 ? 'gain' : 'loss';
  return (
    <View style={{ gap: space.m }}>
      <Section title={`After ${percent(move, 0)}`}>
        <Row first>
          <Text variant="secondary" tone="inkMuted">Total would be</Text>
          <Text variant="title">{moneyOrUnknown(r.totalAfter, c, { decimals: 0 })}</Text>
          {/* One line, shrunk if need be: a minus sign must not be left behind at the end of a line */}
          <Text variant="secondary" weight="medium" tone={changeTone} numberOfLines={1} adjustsFontSizeToFit>
            Change {r.change === null ? 'unknown' : signed(r.change, c, 0)}
          </Text>
          {r.change !== null && r.totalNow !== null && r.totalNow > 0 && (
            <Text variant="secondary" weight="medium" tone={changeTone}>({percent(r.change / r.totalNow)})</Text>
          )}
          <Text variant="secondary" tone="inkMuted">Now {moneyOrUnknown(r.totalNow, c, { decimals: 0 })}</Text>
        </Row>
      </Section>

      {r.outOfDate.length > 0 && (
        <Note warn>
          The broker’s price for {r.outOfDate.join(', ')} is out of date. What if counts {r.outOfDate.length === 1 ? 'it' : 'them'} at the higher value of using {r.outOfDate.length === 1 ? 'it' : 'them'} today, so its starting total differs from Overview’s.
        </Note>
      )}

      {biggest.length > 0 && (
        <Section title="Biggest changes">
          {biggest.map((b, i) => (
            <Row key={b.key} first={i === 0}>
              <Text variant="secondary">{b.name}</Text>
              <Text variant="secondary" weight="medium" tone={b.change > 0 ? 'gain' : 'loss'} numberOfLines={1} adjustsFontSizeToFit>
                {signed(b.change, c, 0)}
              </Text>
            </Row>
          ))}
          {r.biggest.length > shown && (
            <Choice onPress={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${r.biggest.length}`}</Choice>
          )}
        </Section>
      )}

      {r.past.length > 0 && (
        <Section title="Sold options past the agreed price">
          {r.past.map((p, i) => (
            <Past key={p.key} option={p} first={i === 0} />
          ))}
          {puts.length > 0 && (
            <Row first={false}>
              <Text variant="secondary" weight="semibold">
                All these puts would take {moneyOrUnknown(r.moneyNeeded, c, { decimals: 0 })} to buy the shares
              </Text>
            </Row>
          )}
        </Section>
      )}
      {r.past.length === 0 && r.cannotTell.length === 0 && <Note>No sold option would be past its agreed price.</Note>}

      <Notes
        warn
        lines={[
          r.cannotTell.length > 0 && `Can’t tell whether these sold options would be past their agreed price, the share price isn’t known: ${r.cannotTell.join(', ')}.`,
          r.leftOut.length > 0 && `Not in the total, no price or exchange rate: ${r.leftOut.join(', ')}.`,
          ...r.still.map(stillLine),
        ]}
      />
    </View>
  );
}

function Past({ option: p, first }: { option: PastOption; first: boolean }) {
  return (
    <Row first={first}>
      <Text variant="secondary" weight="semibold">{p.name}</Text>
      <Text variant="secondary">
        {brokerInfo[p.broker].name} · {number(p.contracts)} {p.right}{p.contracts === 1 ? '' : 's'} at {price(p.strike, p.currency)}, expiring {shortDate(p.expiry, true)}
        {p.already ? ' · already past today' : ''}
      </Text>
      {p.right === 'put' ? (
        <Text variant="secondary">
          You could have to buy {number(p.shares)} shares for {money(p.money, p.currency)}.
          {p.cash !== null ? ` Cash there in ${p.currency}: ${money(p.cash, p.currency)}.` : ''}
        </Text>
      ) : (
        <Text variant="secondary">
          You could have to hand over {number(p.shares)} shares for {money(p.money, p.currency)}.
          {p.held === null ? ' How many you hold there isn’t known.' : ` You hold ${number(p.held)} of them there for this call.`}
        </Text>
      )}
    </Row>
  );
}
