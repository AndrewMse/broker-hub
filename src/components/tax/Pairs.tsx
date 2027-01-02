import { useState } from 'react';
import { View } from 'react-native';
import type { DividendPair, SettledPair, TradePair } from '@/api/types';
import { Text } from '@/components/Text';
import { tax } from '@/tax/app';
import { color, space } from '@/theme/tokens';
import { dividendLine, entryLine, holdingName, longDate } from './presentation';
import { Choices, TaxAction } from './ui';

/** The flagged pairs and the owner's answers to them. */

type Held = { id: string; name: string }[];

function useSettle() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const settle = (key: string, same: boolean | null) => {
    setBusy(true);
    setFailed(false);
    void tax
      .settle(key, same)
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  const shown = failed && (
    <Text variant="secondary" tone="loss" accessibilityRole="alert">
      The answer couldn’t be saved. Try again.
    </Text>
  );
  return { busy, settle, shown };
}

function Pairs({ pairs, what, ready }: {
  pairs: { key: string; title: string; lines: string[] }[];
  what: 'trade' | 'dividend';
  ready: boolean;
}) {
  const { busy, settle, shown } = useSettle();
  const [all, setAll] = useState(false);
  return (
    <>
      {pairs.slice(0, all ? undefined : 3).map((pair) => (
        <View key={pair.key} style={{ gap: space.s, paddingTop: space.s, borderTopWidth: 1, borderTopColor: color.line }}>
          <View accessible style={{ gap: space.xs }}>
            <Text variant="secondary" weight="semibold">
              {pair.title}
            </Text>
            {pair.lines.map((line, index) => (
              <Text key={index} variant="secondary">
                {line}
              </Text>
            ))}
          </View>
          <Choices>
            {[true, false].map((same) => {
              const label = same ? `Same ${what}` : `Two ${what}s`;
              return (
                <TaxAction key={label} label={label} accessibilityLabel={`${label}: ${pair.title}`} disabled={busy || !ready} onPress={() => settle(pair.key, same)} />
              );
            })}
          </Choices>
        </View>
      ))}
      {pairs.length > 3 && <TaxAction label={all ? 'Show fewer' : `Show all ${pairs.length}`} onPress={() => setAll(!all)} />}
      {shown}
    </>
  );
}

export function TradePairs({ items, held, ready }: { items: TradePair[]; held: Held; ready: boolean }) {
  const pairs = items.map((p) => ({
    key: p.key,
    title: `${holdingName(p.holding, held)}, ${longDate(p.on)}`,
    lines: p.rows.map((row) => entryLine(row, p.currency)),
  }));
  return <Pairs pairs={pairs} what="trade" ready={ready} />;
}

export function DividendPairs({ items, held, ready }: { items: DividendPair[]; held: Held; ready: boolean }) {
  const pairs = items.map((p) => ({ key: p.key, title: `${holdingName(p.holding, held)}, ${longDate(p.on)}`, lines: [dividendLine(p)] }));
  return <Pairs pairs={pairs} what="dividend" ready={ready} />;
}

export function Answered({ items, held, ready }: { items: SettledPair[]; held: Held; ready: boolean }) {
  const { busy, settle, shown } = useSettle();
  return (
    <>
      {items.map((item) => {
        const title = `${holdingName(item.holding, held)}, ${longDate(item.on)}`;
        return (
          <View key={item.key} style={{ gap: space.s }}>
            <Text variant="secondary">
              {title}: you said {item.same ? `it is one ${item.what}` : `these are two ${item.what}s`}.
            </Text>
            <TaxAction label="Undo" accessibilityLabel={`Undo the answer for ${title}`} disabled={busy || !ready} onPress={() => settle(item.key, null)} />
          </View>
        );
      })}
      {shown}
    </>
  );
}
