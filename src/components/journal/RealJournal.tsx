import { useState } from 'react';
import { View } from 'react-native';
import { dataSwitch } from '@/api/client';
import { useDataMode } from '@/api/mode';
import { Choice, Choices } from '@/components/find/Controls';
import { Card } from '@/components/practice-order/ui';
import { LoadError, Loading } from '@/components/States';
import { brokerName } from '@/components/tax/presentation';
import { Text } from '@/components/Text';
import { byCurrency, type RealNote, type RealTrade } from '@/journal/model';
import { loadRealJournal, saveRealNote, subscribeToNotes } from '@/journal/store';
import { dataDate } from '@/lib/format';
import { space } from '@/theme/tokens';
import { Summary } from './Summary';
import { TradeCard } from './TradeCard';
import { TradeList } from './TradeList';
import { useLoad } from './use-load';
import { count } from './words';

// Holdings, a statement or a restored copy change what is listed, as do the notes themselves
const subscribe = (listener: () => void) => {
  const stops = [dataSwitch.subscribe(listener), subscribeToNotes(listener)];
  return () => stops.forEach((stop) => stop());
};

const xtb = 'XTB is typed in and has no trades, so nothing from XTB appears here.';

export function RealJournal() {
  const mode = useDataMode();
  if (mode === 'finding') return <Loading />;
  if (mode === 'failed') return <LoadError what="your accounts" onRetry={() => void dataSwitch.refresh().catch(() => {})} />;
  if (mode === 'sample') {
    return (
      <Card title="No real journal with sample data">
        <Text variant="secondary">
          The figures in the app are invented until you add an account, so there are no trades of yours to list. Add one under Brokers.
        </Text>
      </Card>
    );
  }
  return <Real />;
}

function details(t: RealTrade) {
  const basis = t.basis === 'average' ? 'On the average price paid' : t.basis === 'broker' ? 'Your broker’s figure' : 'Partly your broker’s figure';
  return [
    `${brokerName[t.broker]} · ${dataDate(t.on)}${t.sales > 1 ? ` · ${t.sales} sales that day` : ''}`,
    `${basis}${t.feeUnknown ? '. A fee is unknown, so it may be before fees' : ''}.`,
  ];
}

const save = (t: Pick<RealNote, 'key' | 'name' | 'on'>) => (reason: string, note: string) =>
  saveRealNote({ key: t.key, reason, note, name: t.name, on: t.on });

function Real() {
  const { data, failed, retry } = useLoad(loadRealJournal, subscribe);
  const [picked, setPicked] = useState('');
  if (!data) return failed ? <LoadError what="the journal of your trades" onRetry={retry} /> : <Loading />;

  const groups = byCurrency(data.trades);
  const [currency, trades] = groups.find(([c]) => c === picked) ?? groups.find(([c]) => c === 'USD') ?? groups[0] ?? ['', []];
  return (
    <>
      <Text variant="secondary" tone="inkMuted">
        Your real sales. Only those saved in the app appear: a connection reaches back about a year. Reasons and notes stay on this phone
        and in your copies.
      </Text>
      <Text variant="secondary" tone="inkMuted">
        {xtb}
      </Text>
      {failed && <Text accessibilityRole="alert">The journal couldn’t be read again. This may be out of date.</Text>}
      {data.trades.length === 0 ? (
        <Card title="No finished real trades yet">
          <Text variant="secondary">A sale appears here after Interactive Brokers or eToro reports it.</Text>
        </Card>
      ) : (
        <>
          {groups.length > 1 && (
            <View style={{ gap: space.s }}>
              <Text variant="secondary">Amounts in different currencies aren’t added together. Show trades in:</Text>
              <Choices>
                {groups.map(([c, list]) => (
                  <Choice key={c} selected={c === currency} onPress={() => setPicked(c)}>
                    {`${c === 'XXX' ? 'Unknown currency' : c} (${list.length})`}
                  </Choice>
                ))}
              </Choices>
            </View>
          )}
          <Summary trades={trades} currency={currency} fees="Fees are counted where your broker gives them. This is not a tax figure." />
          <TradeList
            key={currency}
            items={trades}
            render={(t) => (
              <TradeCard
                key={t.key}
                name={t.name}
                details={details(t)}
                amount={t.amount}
                currency={t.currency}
                reason={t.reason}
                note={t.note}
                onSave={save(t)}
              />
            )}
          />
        </>
      )}
      {data.orphans.length > 0 && (
        <>
          <Text variant="title" accessibilityRole="header">
            Notes without a trade
          </Text>
          <Text variant="secondary">{`${count(data.orphans.length, 'note')} kept for trades that aren’t saved in the app now.`}</Text>
          {data.orphans.map((n) => (
            <Card key={n.key}>
              <Text weight="semibold">{`${n.name} · ${dataDate(n.on)}`}</Text>
              {!!n.reason && <Text variant="secondary">{`Reason: ${n.reason}`}</Text>}
              {!!n.note && <Text variant="secondary">{`Note: ${n.note}`}</Text>}
            </Card>
          ))}
        </>
      )}
    </>
  );
}
