import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from '@/components/Text';
import { supports } from '@/find/calculations';
import { expiries } from '@/find/dates';
import { useFindAccounts, useFindFacts } from '@/find/queries';
import { dataDate } from '@/lib/format';
import { newYorkDay } from '@/logic/options';
import type { Right } from '@/logic/options';
import { cleanCode, validCode } from '@/watchlist/model';
import { Compare } from './Compare';
import { Choice, Choices, dollars, Events, Expiry, stack, unsupported } from './Controls';
import { RightChoices, Roll } from './Roll';
import { StockPicker } from './StockPicker';
import { Strikes } from './Strikes';

const labels = { strikes: 'Strikes & payoff', compare: 'Compare', roll: 'Work out a roll' } as const;
type Tool = keyof typeof labels;

export function Find({ initialCode }: { initialCode?: string }) {
  const cleaned = cleanCode(initialCode ?? '');
  const [code, setCode] = useState(validCode(cleaned) ? cleaned : '');
  const [tool, setTool] = useState<Tool>('strikes');
  const [right, setRight] = useState<Right>('put');
  const [date, setDate] = useState('');
  const accounts = useFindAccounts();
  const [query] = useFindFacts(tool === 'strikes' && code ? [code] : []);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const today = newYorkDay(now);
  const dates = expiries(now);
  const inAMonth = newYorkDay(new Date(now.getTime() + 28 * 86_400_000));
  const expiry = dates.includes(date) ? date : dates.find((day) => day >= inAMonth) ?? dates[0] ?? '';
  const facts = query?.data;

  return (
    <View style={stack}>
      <Choices>{(Object.keys(labels) as Tool[]).map((item) =>
        <Choice key={item} selected={item === tool} onPress={() => setTool(item)}>{labels[item]}</Choice>,
      )}</Choices>
      <Text variant="secondary">Option estimates use the past year’s price swings. They aren’t market quotes and the real price at your broker can be quite different. Earnings dates are unknown. Use standard contracts of 100 shares.</Text>
      {tool !== 'roll' && <>
        <RightChoices right={right} onChange={setRight} />
        <Text variant="secondary">{right === 'put' ? 'A put may require you to buy shares at the agreed price.' : 'A call may require you to sell shares at the agreed price.'} Check the dates your broker offers.</Text>
        <Expiry dates={dates} value={expiry} onChange={setDate} />
      </>}
      {tool === 'strikes' && <>
        <StockPicker accounts={accounts.data} onPick={setCode} />
        {accounts.pending && <Text variant="secondary">Loading your saved holdings…</Text>}
        {accounts.failed && <Text variant="secondary">Couldn’t read your saved holdings.</Text>}
        {!code && <Text>{cleaned && !validCode(cleaned) ? 'That stock code isn’t valid. Choose another stock.' : 'Choose a stock to see suggested prices.'}</Text>}
        {code && <Text variant="title" accessibilityRole="header">{facts?.listing.name ?? code}{facts?.listing.name && facts.listing.name !== code ? ` · ${code}` : ''}</Text>}
        {query?.isPending && <Text>Loading price history…</Text>}
        {query?.isError && <><Text>{query.error.message}</Text><Choice onPress={() => void query.refetch()}>Retry {code}</Choice></>}
        {facts && !supports(facts.listing) && <Text>{unsupported}</Text>}
        {facts && supports(facts.listing) && <>
          <Text>Latest share price · {dollars(facts.price)} · {dataDate(facts.at)}</Text>
          <Events facts={facts} today={today} expiry={expiry} />
          <Strikes key={`${code}:${right}:${expiry}`} facts={facts} right={right} expiry={expiry} now={now} accounts={accounts.data} />
        </>}
      </>}
      {tool === 'compare' && <Compare initial={code} accounts={accounts.data} right={right} expiry={expiry} now={now} today={today} />}
      {tool === 'roll' && <Roll initial={code} accounts={accounts.data} pending={accounts.pending} failed={accounts.failed} now={now} today={today} />}
    </View>
  );
}
