import { useState, type ReactNode } from 'react';
import { Action } from '@/components/practice-order/ui';
import { Text } from '@/components/Text';

const step = 20;

/** The first trades, and more on request. */
export function TradeList<T>({ items, render }: { items: T[]; render: (item: T) => ReactNode }) {
  const [shown, setShown] = useState(step);
  return (
    <>
      <Text variant="title" accessibilityRole="header">
        Finished trades
      </Text>
      {items.slice(0, shown).map(render)}
      {items.length > shown && <Action second label={`Show more (${items.length - shown} left)`} onPress={() => setShown(shown + step)} />}
    </>
  );
}
