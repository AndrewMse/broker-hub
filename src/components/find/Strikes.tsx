import { useState } from 'react';
import { View } from 'react-native';
import { Panel } from '@/components/Section';
import { Text } from '@/components/Text';
import { amount, estimate, sharesPerContract, strikeFacts, strikes, usable } from '@/find/calculations';
import type { Right } from '@/logic/options';
import type { StockFacts } from '@/prices/types';
import type { BookAccount } from '@/book/types';
import { Choice, Choices, dollars, fraction, nextToNothing, noHistory, nothing, NumberField, stack, useNumberField } from './Controls';
import { Payoff } from './Payoff';

export function Strikes({ facts, right, expiry, now, accounts }: {
  facts: StockFacts; right: Right; expiry: string; now: Date; accounts: BookAccount[];
}) {
  const list = strikes(right, facts.price);
  const [chosen, setChosen] = useState<number | null>(null);
  const sharesHeld = accounts.flatMap((a) => a.holdings).filter((h) =>
    h.code === facts.listing.code && h.currency === 'USD' && (h.form === 'share' || h.form === 'etf') && h.qty > 0,
  ).reduce((sum, h) => sum + h.qty, 0);
  return (
    <>
      {!facts.volatility1y && <Text>{noHistory} You can enter a price from your broker.</Text>}
      <Text>Choose the price you agree on (the strike). Check which prices your broker offers.</Text>
      <Choices>{list.map((strike) => <Choice key={strike} selected={chosen === strike} onPress={() => setChosen(strike)}>{dollars(strike)}</Choice>)}</Choices>
      <Sale key={chosen ?? 'custom'} facts={facts} right={right} expiry={expiry} now={now} strike={chosen} sharesHeld={sharesHeld} />
      {list.map((strike) => {
        const value = estimate(facts, right, strike, expiry, now);
        const premium = usable(value);
        const details = premium === null ? null : strikeFacts(right, facts.price, strike, premium);
        return (
          <Panel key={strike} style={{ paddingVertical: 12, gap: 4 }}>
            <Text weight="semibold">{dollars(strike)} agreed price</Text>
            {value?.belowFloor
              ? <Text>Estimate · {nothing} per share. {nextToNothing}</Text>
              : <Text>{details ? `Estimate · ${dollars(premium)} per share · ${dollars(details.income)} per contract` : 'Estimate · Unknown'}</Text>}
            <Text>Chance of finishing {right === 'put' ? 'below' : 'above'} · {value ? fraction(value.chance) : 'Unknown'}</Text>
            <Text>{right === 'put' ? `Cash needed · ${dollars(amount(strike))}` : 'Shares needed · 100 per contract'}</Text>
            {right === 'call' && <Text>Agreed price · {distance((strike - facts.price) / facts.price, 'above', 'below')} today</Text>}
            {!value?.belowFloor && <>
              <Text>{right === 'call' ? 'Break-even if shares cost today’s price' : 'Break-even'} · {dollars(details?.breakEven ?? null)}{details ? `, ${distance(details.cushion, 'below', 'above')} today` : ''}</Text>
              <Text>Income as a share of {right === 'put' ? 'cash needed' : 'today’s share value'} · {details ? fraction(details.incomeShare) : 'Unknown'}</Text>
            </>}
          </Panel>
        );
      })}
    </>
  );
}

function distance(fractional: number, positive: string, negative: string) {
  return `${fraction(Math.abs(fractional))} ${fractional >= 0 ? positive : negative}`;
}

function Sale({ facts, right, expiry, now, strike, sharesHeld }: {
  facts: StockFacts; right: Right; expiry: string; now: Date; strike: number | null; sharesHeld: number;
}) {
  const agreed = useNumberField('', 0.01);
  const typedPrice = useNumberField();
  const contracts = useNumberField('1', 1, true);
  const cost = useNumberField('', 0.01);
  const [combined, setCombined] = useState(false);
  const k = agreed.empty ? strike : agreed.value;
  const value = k === null ? null : estimate(facts, right, k, expiry, now);
  const premium = typedPrice.empty ? usable(value) : typedPrice.value;
  const units = contracts.value === null ? null : contracts.value * sharesPerContract;
  const details = k !== null && premium !== null ? strikeFacts(right, facts.price, k, premium) : null;

  return (
    <View style={stack}>
      <Panel style={{ paddingVertical: 12, gap: 12 }}>
        <Text variant="title" accessibilityRole="header">Payoff</Text>
        <NumberField label="Agreed price per share from your broker" field={agreed}
          fallback={k === null ? 'Choose a price above or type your own.' : `Using ${dollars(k)}.`} />
        <NumberField label="Option price per share from your broker" field={typedPrice}
          fallback={value?.belowFloor ? `Estimate · ${nothing} per share. ${nextToNothing}`
            : value ? `Estimate · ${dollars(value.price)} per share`
            : k === null ? 'Choose an agreed price first.' : 'Estimate unknown.'} />
        <NumberField label="Number of contracts" field={contracts} />
        {right === 'call' && <>
          {sharesHeld > 0 && <Text>Your saved accounts show {sharesHeld} shares. Check how many are free to use at your broker.</Text>}
          <Choice selected={combined} onPress={() => setCombined(!combined)}>Include shares used for the call</Choice>
          {combined && <NumberField label="Cost per share for the shares used" field={cost}
            fallback={units === null ? undefined : `Enter what you paid per share for the ${units} shares used.`} />}
        </>}
        {premium !== null && contracts.value !== null &&
          <Text>{typedPrice.empty ? 'Estimated' : 'Typed'} income · {dollars(amount(premium, contracts.value))}</Text>}
        {k !== null && units !== null && right === 'put' && <Text>Cash needed · {dollars(k * units)}</Text>}
        {units !== null && right === 'call' && <Text>Shares needed · {units}</Text>}
        {k !== null && <Text>Estimated chance of finishing {right === 'put' ? 'below' : 'above'} · {value ? fraction(value.chance) : 'Unknown'}</Text>}
        {details && <Text>Income as a share of {right === 'put' ? 'cash needed' : 'today’s share value'} · {fraction(details.incomeShare)}</Text>}
      </Panel>
      {k !== null && premium === null && <Text variant="secondary">
        No result at expiry to show without an option price. Type one from your broker above.
      </Text>}
      {k !== null && premium !== null && contracts.value !== null && (!combined || cost.value !== null) &&
        <Payoff right={right} strike={k} premium={premium} contracts={contracts.value} basis={combined ? cost.value : null} spot={facts.price} />}
    </View>
  );
}
