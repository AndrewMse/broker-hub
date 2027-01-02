import { router } from 'expo-router';
import { useState } from 'react';
import { LayoutAnimation, Pressable, useWindowDimensions, View } from 'react-native';
import type { Broker, BrokerId, Currency, PositionGroup } from '@/api/types';
import { missingValue, money, optionLabel, percent, quantity, unknown } from '@/lib/format';
import { color, radius } from '@/theme/tokens';
import { InstrumentAvatar } from './Avatar';
import { BrokerDisc } from './BrokerDisc';
import { HoldingLine } from './HoldingLine';
import { Icon } from './Icon';
import { FormPill } from './Pill';
import { useStockCode } from './stock/use-stock-code';
import { Text } from './Text';

interface Props {
  group: PositionGroup;
  brokers: Map<BrokerId, Broker>;
  currency: Currency;
  /** Inside a single-broker section, omit redundant broker discs on single-holding rows. */
  hideSingleBrokerDisc?: boolean;
}

/**
 * One row per instrument. Held at several brokers (or several legs) -> the chevron expands the split.
 * Tapping the main row opens the instrument. Adapts cleanly to long names, large numbers and large text.
 */
export function PositionGroupRow({ group, brokers, currency, hideSingleBrokerDisc = false }: Props) {
  const [open, setOpen] = useState(false);
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale >= 1.35;

  const { instrument, holdings } = group;
  const code = useStockCode(holdings);
  const brokerIds = [...new Set(holdings.map((h) => h.brokerId))];
  const multi = holdings.length > 1;
  const single = holdings[0];
  const leftOut = holdings.filter((h) => h.valueBase === null).length;
  const value = group.valueBase === null ? missingValue(holdings) : money(group.valueBase, currency);
  const returnText = group.returnPct === null ? unknown : percent(group.returnPct);

  const singleDetail = single?.option
    ? `${single.quantity < 0 ? 'Short' : 'Long'} ${Math.abs(single.quantity)} × ${optionLabel(single.option, single.option.currency)}`
    : single
      ? `${single.quantity < 0 ? 'Short ' : ''}${quantity(Math.abs(single.quantity), single.unitLabel)}`
      : '';

  const toggle = () => {
    LayoutAnimation.configureNext(LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'));
    setOpen((o) => !o);
  };

  return (
    <View style={{ backgroundColor: color.surface, borderRadius: radius.row, borderWidth: 1, borderColor: color.line, overflow: 'hidden' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${instrument.name}, ${value}, return ${returnText}`}
          onPress={() => router.push(code ? { pathname: '/stock/[code]', params: { code } } : { pathname: '/instrument/[id]', params: { id: instrument.id } })}
          style={({ pressed }) => ({
            flex: 1,
            minHeight: 56,
            padding: 14,
            paddingRight: multi ? 6 : 14,
            gap: stacked ? 10 : 0,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <View style={{ flexDirection: 'row', alignItems: stacked ? 'flex-start' : 'center', gap: 12 }}>
            <InstrumentAvatar instrument={instrument} />
            <View style={{ flex: 1, gap: 5 }}>
              <Text variant="body" numberOfLines={stacked ? undefined : 2}>
                {instrument.name}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                {!(hideSingleBrokerDisc && !multi) && (
                  <View style={{ flexDirection: 'row' }}>
                    {brokerIds.map((id, i) => {
                      const b = brokers.get(id);
                      return b ? (
                        <View key={id} style={{ marginLeft: i ? -5 : 0 }}>
                          <BrokerDisc broker={b} />
                        </View>
                      ) : null;
                    })}
                  </View>
                )}
                {multi ? (
                  <Text variant="small" tone="inkMuted">
                    {brokerIds.length > 1 ? `${brokerIds.length} brokers` : `${holdings.length} holdings`}
                    {leftOut > 0 && group.valueBase !== null ? ` · ${leftOut} of ${holdings.length} not counted` : ''}
                  </Text>
                ) : (
                  <>
                    <FormPill form={single.form} via={single.via} />
                    {hideSingleBrokerDisc && singleDetail ? (
                      <Text variant="small" tone="inkMuted">
                        {singleDetail}
                      </Text>
                    ) : null}
                  </>
                )}
              </View>
            </View>

            {!stacked && (
              <View style={{ alignItems: 'flex-end', gap: 5, flexShrink: 0, maxWidth: '44%' }}>
                <Text variant="body" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                  {value}
                </Text>
                <Text variant="small" tone={group.returnPct === null ? 'inkMuted' : group.returnPct >= 0 ? 'gain' : 'loss'}>
                  {returnText}
                </Text>
              </View>
            )}
          </View>

          {stacked && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, paddingLeft: 50 }}>
              <Text variant="body">{value}</Text>
              <Text variant="small" tone={group.returnPct === null ? 'inkMuted' : group.returnPct >= 0 ? 'gain' : 'loss'}>
                {returnText}
              </Text>
            </View>
          )}
        </Pressable>

        {multi && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={open ? `Hide split for ${instrument.name}` : `Show split for ${instrument.name}`}
            accessibilityState={{ expanded: open }}
            onPress={toggle}
            hitSlop={6}
            style={{ minWidth: 44, minHeight: 56, paddingHorizontal: 12, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' }}
          >
            <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
              <Icon name="chevron-down" size={18} tint={color.inkMuted} />
            </View>
          </Pressable>
        )}
      </View>

      {multi && open && (
        <View style={{ backgroundColor: color.sunken, borderTopWidth: 1, borderTopColor: color.line, paddingHorizontal: 14, paddingVertical: 4 }}>
          {holdings.map((h) => {
            const b = brokers.get(h.brokerId);
            return b ? <HoldingLine key={h.id} holding={h} broker={b} currency={currency} /> : null;
          })}
        </View>
      )}
    </View>
  );
}
