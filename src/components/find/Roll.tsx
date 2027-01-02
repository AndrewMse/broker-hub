import { useState } from 'react';
import { View } from 'react-native';
import { Panel } from '@/components/Section';
import { Text } from '@/components/Text';
import { oldShares } from '@/book/splits';
import type { BookAccount, BookHolding } from '@/book/types';
import { brokerInfo } from '@/brokers/info';
import { estimate, roll, sharesPerContract, supports, usable } from '@/find/calculations';
import { expiries } from '@/find/dates';
import { useFindFacts } from '@/find/queries';
import { dataDate, shortDate } from '@/lib/format';
import { expiryMoment } from '@/logic/options';
import type { Right } from '@/logic/options';
import type { StockFacts } from '@/prices/types';
import { Choice, Choices, dollars, Events, Expiry, Field, nextToNothing, noHistory, nothing, NumberField, stack, unsupported, useNumberField } from './Controls';
import { StockPicker } from './StockPicker';

export function Roll({ initial, accounts, pending, failed, now, today }: {
  initial: string; accounts: BookAccount[]; pending: boolean; failed: boolean; now: Date; today: string;
}) {
  const [selected, setSelected] = useState('');
  const sold = accounts.flatMap((a) => a.holdings).filter((h) => h.form === 'option' && h.qty < 0);
  const keyOf = (h: BookHolding) => `${h.broker}:${h.id}`;
  const holding = sold.find((h) => keyOf(h) === selected);
  const account = holding && accounts.find((a) => a.holdings.includes(holding));
  const option = holding?.option;
  return (
    <View style={stack}>
      <Text>Work out what it would cost to buy back a sold option and sell one with a later expiry. This only calculates. Check the new date and agreed price with your broker.</Text>
      {pending && <Text>Loading sold options…</Text>}
      {failed && <Text>Couldn’t read sold options. You can type one in.</Text>}
      {!pending && !failed && !sold.length && <Text>No sold options from saved accounts are available here.</Text>}
      <Choice selected={!holding} onPress={() => setSelected('')}>Type in an option</Choice>
      {sold.map((h) => <Choice key={keyOf(h)} selected={holding === h} onPress={() => setSelected(keyOf(h))}>
        {h.name} · {brokerInfo[h.broker].name}
      </Choice>)}
      {!holding ? <TypedRoll key={initial} initial={initial} accounts={accounts} now={now} today={today} />
        : !option || !holding.code ? <Text>The stock or contract details are unknown.</Text>
        : holding.currency !== 'USD' || option.multiplier !== sharesPerContract || !Number.isSafeInteger(holding.qty)
          ? <Text>{unsupported}</Text>
          : !openDate(option.expiry, now) ? <Text>This option has already expired or its expiry is unknown.</Text>
          : <RollNumbers key={keyOf(holding)} code={holding.code} now={now} today={today}
              right={option.kind} oldExpiry={option.expiry} oldStrike={option.strike} contracts={-holding.qty}
              firstPrice={originalPrice(holding)}
              splitSince={(facts) => !!account && !!holding.code && oldShares(account, holding, new Map([[holding.code, facts]])) !== 1} />}
    </View>
  );
}

function originalPrice(holding: BookHolding) {
  if (!holding.lots.length || holding.lots.some((lot) => lot.qty >= 0 || lot.price < 0 || !Number.isFinite(lot.price))) return null;
  const qty = holding.lots.reduce((sum, lot) => sum + lot.qty, 0);
  return qty === holding.qty ? holding.lots.reduce((sum, lot) => sum + lot.qty * lot.price, 0) / qty : null;
}

function openDate(text: string, now: Date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(text);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === text && expiryMoment(text) > now;
}

export function RightChoices({ right, onChange }: { right: Right; onChange: (right: Right) => void }) {
  return <Choices>
    <Choice selected={right === 'put'} onPress={() => onChange('put')}>Sell a put</Choice>
    <Choice selected={right === 'call'} onPress={() => onChange('call')}>Sell a call</Choice>
  </Choices>;
}

function TypedRoll({ initial, accounts, now, today }: { initial: string; accounts: BookAccount[]; now: Date; today: string }) {
  const [code, setCode] = useState(initial);
  const [right, setRight] = useState<Right>('put');
  const [expiry, setExpiry] = useState('');
  const oldStrike = useNumberField('', 0.01);
  const contracts = useNumberField('1', 1, true);
  const valid = openDate(expiry, now);
  return (
    <>
      <StockPicker accounts={accounts} onPick={setCode} />
      <RightChoices right={right} onChange={setRight} />
      <Field label="Current expiry (YYYY-MM-DD)" value={expiry} onChange={setExpiry} />
      {!!expiry && !valid && <Text>Enter a valid expiry that hasn’t passed.</Text>}
      <NumberField label="Current agreed price per share" field={oldStrike} />
      <NumberField label="Number of contracts" field={contracts} />
      {!code && <Text>Choose the stock for this option.</Text>}
      {!!code && valid && oldStrike.value !== null && contracts.value !== null &&
        <RollNumbers key={`${code}:${right}:${expiry}:${oldStrike.value}`} code={code} now={now} today={today} right={right}
          oldExpiry={expiry} oldStrike={oldStrike.value} contracts={contracts.value} firstPrice={null} />}
    </>
  );
}

function RollNumbers({ code, right, oldExpiry, oldStrike, contracts, firstPrice, splitSince, now, today }: {
  code: string; right: Right; oldExpiry: string; oldStrike: number; contracts: number; firstPrice: number | null;
  /** The stock has split since the saved option was last updated, so its agreed price is an old one */
  splitSince?: (facts: StockFacts) => boolean;
  now: Date; today: string;
}) {
  const [query] = useFindFacts([code]);
  const [date, setDate] = useState('');
  const dates = expiries(now, oldExpiry);
  const expiry = dates.includes(date) ? date : dates[0] ?? '';
  const strike = useNumberField(String(oldStrike), 0.01);
  const original = useNumberField();
  const back = useNumberField();
  const next = useNumberField();
  const facts = query.data;
  const split = !!facts && !!splitSince?.(facts);
  const eligible = facts && !split && supports(facts.listing);
  const oldValue = eligible ? estimate(facts, right, oldStrike, oldExpiry, now) : null;
  const newValue = eligible && strike.value !== null ? estimate(facts, right, strike.value, expiry, now) : null;
  const oldEstimate = usable(oldValue);
  const newEstimate = usable(newValue);
  const result = eligible && expiry && strike.value !== null ? roll(right, contracts, strike.value,
    back.empty ? oldEstimate : back.value, next.empty ? newEstimate : next.value, original.empty ? firstPrice : original.value) : null;

  return (
    <Panel style={{ paddingVertical: 12, gap: 12 }}>
      <Text variant="title" accessibilityRole="header">{code} · {right} · {contracts} {contracts === 1 ? 'contract' : 'contracts'}</Text>
      <Text>Current agreed price {dollars(oldStrike)} · expires {shortDate(oldExpiry, true)}</Text>
      {query.isPending && <Text>Loading price history…</Text>}
      {query.isError && <><Text>{query.error.message}</Text><Choice onPress={() => void query.refetch()}>Retry {code}</Choice></>}
      {split && <Text>{code} has split since this option was last updated, so its agreed price and number of contracts are out of date. Update the account first, or type in the option as your broker shows it now.</Text>}
      {facts && !split && !eligible && <Text>{unsupported}</Text>}
      {eligible && <>
        <Text>Latest share price · {dollars(facts.price)} · {dataDate(facts.at)}</Text>
        {!facts.volatility1y && <Text>{noHistory} You can enter prices from your broker.</Text>}
        <Expiry dates={dates} value={expiry} onChange={setDate} />
        {expiry && <Events facts={facts} today={today} expiry={expiry} />}
        <NumberField label="New agreed price per share" field={strike} />
        <NumberField label="What you first received per share" field={original}
          fallback={firstPrice === null ? 'Unknown. Enter it to see the new break-even.' : `Saved account cost · ${dollars(firstPrice)} per share`} />
        <NumberField label="Buy-back price per share from your broker" field={back}
          fallback={oldValue?.belowFloor ? `Estimate · ${nothing} per share. Buying it back should cost next to nothing.`
            : oldEstimate === null ? 'Estimate unknown.' : `Estimate · ${dollars(oldEstimate)} per share`} />
        <NumberField label="New option price per share from your broker" field={next}
          fallback={newValue?.belowFloor ? `Estimate · ${nothing} per share. ${nextToNothing}`
            : newEstimate === null ? 'Estimate unknown.' : `Estimate · ${dollars(newEstimate)} per share`} />
        {result && <>
          <Text>Buy-back cost · {dollars(result.buyBack)}</Text>
          <Text>New option income · {dollars(result.newIncome)}</Text>
          <Text>Difference per contract · {difference(result.each)}</Text>
          <Text>Total difference · {difference(result.total)}</Text>
          <Text>{right === 'put' ? 'New break-even if you buy the shares' : 'New break-even for the call alone'} · {dollars(result.effective)} per share, including the first sale</Text>
          <Text>New expiry · {shortDate(expiry, true)}</Text>
        </>}
      </>}
    </Panel>
  );
}

function difference(value: number | null) {
  if (value === null) return 'Unknown';
  return value < 0 ? `Pay ${dollars(-value)}` : value > 0 ? `Receive ${dollars(value)}` : dollars(0);
}
