import { useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { Panel } from '@/components/Section';
import { Text } from '@/components/Text';
import type { BookAccount } from '@/book/types';
import { amount, pickStrike, strikeFacts, supports, usable } from '@/find/calculations';
import { useFindFacts } from '@/find/queries';
import { dataDate } from '@/lib/format';
import type { Right } from '@/logic/options';
import { Choice, Choices, dollars, Events, fraction, nextToNothing, noHistory, nothing, stack, unsupported } from './Controls';
import { StockPicker } from './StockPicker';

const sorts = { code: 'Stock code', income: 'Income share', chance: 'Chance' } as const;
type Sort = keyof typeof sorts;

export function Compare({ initial, accounts, right, expiry, now, today }: {
  initial: string; accounts: BookAccount[]; right: Right; expiry: string; now: Date; today: string;
}) {
  const [codes, setCodes] = useState(initial ? [initial] : []);
  const [sort, setSort] = useState<Sort>('code');
  const { width, fontScale } = useWindowDimensions();
  const queries = useFindFacts(codes);
  const rows = codes.map((code, index) => {
    const query = queries[index];
    const facts = query.data;
    const eligible = facts && supports(facts.listing);
    const chosen = eligible ? pickStrike(facts, right, expiry, now) : null;
    const premium = usable(chosen);
    const summary = facts && chosen && premium !== null ? strikeFacts(right, facts.price, chosen.strike, premium) : null;
    const reason = query.isPending ? 'Loading price history…' : query.error?.message ?? (!facts || !eligible ? unsupported :
      !facts.volatility1y ? noHistory : 'None of the suggested prices meets the 20% chance limit.');
    return { code, query, facts, chosen, summary, reason };
  }).sort((a, b) => {
    const byCode = a.code.localeCompare(b.code);
    // Next to nothing ranks under any real income, and over a stock with no estimate
    const income = (row: typeof a) => row.summary?.incomeShare ?? (row.chosen ? 0 : -1);
    if (sort === 'income') return income(b) - income(a) || byCode;
    if (sort === 'chance') return (a.chosen?.chance ?? 2) - (b.chosen?.chance ?? 2) || byCode;
    return byCode;
  });

  return (
    <View style={stack}>
      <Text>For each stock, Find picks the agreed price nearest today’s price on the buying or selling side or at today’s price, with at most a 20% estimated chance of finishing past it.</Text>
      <Text>{codes.length} of 12 stocks</Text>
      {codes.length < 12 && <StockPicker accounts={accounts} onPick={(code) => setCodes((list) => list.includes(code) || list.length >= 12 ? list : [...list, code])} />}
      {!codes.length ? <Text>Choose stocks to compare.</Text> : <>
        <Text>Sort by</Text>
        <Choices>{(Object.keys(sorts) as Sort[]).map((key) =>
          <Choice key={key} selected={sort === key} onPress={() => setSort(key)}>{sorts[key]}</Choice>,
        )}</Choices>
        <Text variant="secondary">{fontScale < 1.35 && 'Swipe sideways to see more stocks. '}Figures are for one contract.</Text>
        <ScrollView horizontal={fontScale < 1.35} scrollEnabled={fontScale < 1.35} contentContainerStyle={stack}
          nestedScrollEnabled>
          {rows.map(({ code, facts, query, chosen, summary, reason }) => (
            <Panel key={code} style={{ width: fontScale < 1.35 ? Math.min(240, width - 48) : undefined, paddingVertical: 12, gap: 8 }}>
              <Text variant="title" accessibilityRole="header">{code}</Text>
              {facts && chosen ? <>
                <Text>Share price · {dollars(facts.price)} · {dataDate(facts.at)}</Text>
                <Text>Agreed price · {dollars(chosen.strike)}</Text>
                <Text>{summary ? `Estimate · ${dollars(chosen.price)} per share · ${dollars(summary.income)} per contract`
                  : `Estimate · ${nothing} per share. ${nextToNothing}`}</Text>
                <Text>Chance of finishing past agreed price · {fraction(chosen.chance)}</Text>
                <Text>{right === 'put' ? `Cash needed · ${dollars(amount(chosen.strike))}` : 'Shares needed · 100'}</Text>
                {summary && <>
                  <Text>Income share · {fraction(summary.incomeShare)}</Text>
                  <Text>{right === 'call' ? 'Break-even if shares cost today’s price' : 'Break-even'} · {dollars(summary.breakEven)}</Text>
                </>}
              </> : <Text>{reason}</Text>}
              {facts && supports(facts.listing) && <Events facts={facts} today={today} expiry={expiry} />}
              {query.isError && <Choice onPress={() => void query.refetch()}>Retry {code}</Choice>}
              <Choice onPress={() => setCodes((list) => list.filter((item) => item !== code))}>Remove {code}</Choice>
            </Panel>
          ))}
        </ScrollView>
      </>}
    </View>
  );
}
