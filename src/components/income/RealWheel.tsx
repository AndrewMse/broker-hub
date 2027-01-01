import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { brokerInfo } from '@/brokers/info';
import { Section } from '@/components/Section';
import { Text } from '@/components/Text';
import type { RealWheels, WheelEntry, WheelStage, WheelStock } from '@/income/wheel';
import { optionWords, shareWords } from '@/income/words';
import { money, price, shortDate } from '@/lib/format';
import { space } from '@/theme/tokens';
import { AfterLines, Notes, Row } from './parts';

const stages: Record<WheelStage, string> = { shares: 'Holding shares', puts: 'Selling puts', calls: 'Selling calls', none: 'Nothing open' };
const shown = 5;

/** Each stock's option history, from your own trades. */
export function RealWheel({ wheels }: { wheels: RealWheels }) {
  if (!wheels.stocks.length) {
    return (
      <View style={{ gap: space.m }}>
        <Text align="center" style={{ paddingTop: space.xl }}>
          No option history to show.
        </Text>
        <Notes lines={wheels.notes} />
      </View>
    );
  }
  return (
    <>
      <Text variant="secondary" tone="inkMuted">
        For each stock: puts sold, shares bought, calls sold, as your trades show them.
      </Text>
      {wheels.stocks.map((s) => (
        <Stock key={s.key} stock={s} />
      ))}
      <Notes lines={[wheels.from && `Your trade history starts on ${shortDate(wheels.from, true)}.`, ...wheels.notes]} />
    </>
  );
}

function Stock({ stock: s }: { stock: WheelStock }) {
  const [all, setAll] = useState(false);
  const entries = all ? s.entries : s.entries.slice(0, shown);
  const name = s.name || 'Stock not known';
  return (
    <Section title={name} aside={stages[s.stage]}>
      <Row first>
        <Text variant="secondary">
          {brokerInfo[s.broker].name}
          {s.after ? ` · ${s.after.shares} share${s.after.shares === 1 ? '' : 's'}` : ''}
        </Text>
        {s.after && <AfterLines after={s.after} currency={s.currency} />}
        {s.open.map((o) => (
          <Text key={o.id} variant="secondary">
            Open: {o.contracts} {o.right}{o.contracts === 1 ? '' : 's'} at {price(o.strike, s.currency)}, expiring {shortDate(o.expiry, true)}
          </Text>
        ))}
      </Row>
      {entries.map((entry) => (
        <Entry key={entry.id} entry={entry} currency={s.currency} />
      ))}
      {s.entries.length > shown && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={all ? `Show less history for ${name}` : `Show all history for ${name}`}
          onPress={() => setAll(!all)}
          style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
        >
          <Text variant="secondary" weight="medium" tone="accent">
            {all ? 'Show less' : `Show all ${s.entries.length}`}
          </Text>
        </Pressable>
      )}
    </Section>
  );
}

function Entry({ entry, currency }: { entry: WheelEntry; currency: string }) {
  let words: string;
  let figure: string | null = null;
  if (entry.type === 'shares') {
    words = shareWords(entry.trade, price(entry.trade.price, currency));
  } else {
    const e = entry.event;
    words = optionWords(e, e.option ? price(e.option.strike, currency) : null, e.option ? shortDate(e.option.expiry, true) : null);
    if (e.what === 'sold') figure = e.cash === null ? null : `Received ${money(e.cash, currency)}`;
    else if (e.what === 'bought') figure = e.cash === null ? null : `Paid ${money(-e.cash, currency)}`;
    else if (e.result !== null && e.result !== 0) figure = `Result ${money(e.result, currency, { sign: true })}`;
  }
  return (
    <Row first={false}>
      <Text variant="small" weight="regular" tone="inkMuted">
        {shortDate(entry.on, true)}
      </Text>
      <Text variant="secondary">{words}</Text>
      {figure && <Text variant="secondary" weight="medium">{figure}</Text>}
    </Row>
  );
}
