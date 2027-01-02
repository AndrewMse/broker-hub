import { useWindowDimensions, View } from 'react-native';
import type { Broker, Currency, Holding } from '@/api/types';
import { missingValue, money, moneyOrUnknown, optionLabel, quantity } from '@/lib/format';
import { BrokerDisc } from './BrokerDisc';
import { FormPill } from './Pill';
import { Text } from './Text';

/** One broker's slice of a position: broker, amount, form, value. */
export function HoldingLine({ holding, broker, currency }: { holding: Holding; broker: Broker; currency: Currency }) {
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.35;
  const { valueBase, costBase } = holding;
  const pnl = valueBase === null || costBase === null ? null : valueBase - costBase;
  const o = holding.option;
  const qtyText = o
    ? `${holding.quantity < 0 ? 'Short' : 'Long'} ${Math.abs(holding.quantity)} × ${optionLabel(o, o.currency)}`
    : `${holding.quantity < 0 ? 'Short ' : ''}${quantity(Math.abs(holding.quantity), holding.unitLabel)}`;

  return (
    <View style={{ paddingVertical: 10, gap: stacked ? 6 : 0 }}>
      <View style={{ flexDirection: 'row', alignItems: stacked ? 'flex-start' : 'center', gap: 10 }}>
        <BrokerDisc broker={broker} size={22} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="secondary" weight="medium">
            {broker.shortName}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <Text variant="small" tone="inkMuted">
              {qtyText}
            </Text>
            <FormPill form={holding.form} via={holding.via} />
          </View>
        </View>
        {!stacked && (
          <View style={{ alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
            <Text variant="secondary" weight="medium">
              {valueBase === null ? missingValue([holding]) : money(valueBase, currency)}
            </Text>
            <Text variant="small" tone={pnl === null ? 'inkMuted' : pnl >= 0 ? 'gain' : 'loss'}>
              {moneyOrUnknown(pnl, currency, { sign: true })}
            </Text>
          </View>
        )}
      </View>

      {stacked && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, paddingLeft: 32 }}>
          <Text variant="secondary" weight="medium">
            {valueBase === null ? missingValue([holding]) : money(valueBase, currency)}
          </Text>
          <Text variant="small" tone={pnl === null ? 'inkMuted' : pnl >= 0 ? 'gain' : 'loss'}>
            {moneyOrUnknown(pnl, currency, { sign: true })}
          </Text>
        </View>
      )}
    </View>
  );
}
