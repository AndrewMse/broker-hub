import { View } from 'react-native';
import { useBookAccounts } from '@/api/queries';
import type { Valued } from '@/book/value';
import { standInSwitch } from '@/book/current';
import { brokerInfo } from '@/brokers/info';
import { Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { dataDate, moneyOrUnknown, number, optionLabel } from '@/lib/format';
import type { StockFacts } from '@/prices/types';
import { color, radius, space } from '@/theme/tokens';
import { holdingsFor } from '@/watchlist/holdings';
import { StockButton } from './StockControls';

function HoldingValue({ item }: { item: Valued }) {
  const { holding, value, cost } = item;
  const result = value !== null && cost !== null ? value - cost : null;
  const size = number(Math.abs(holding.qty), 4);
  const direction = holding.option ? (holding.qty < 0 ? 'Sold' : 'Bought') : holding.qty < 0 ? 'Short' : 'Own';
  return (
    <View style={{ gap: space.xs }}>
      {holding.option && <Text>{optionLabel({ ...holding.option, right: holding.option.kind }, holding.currency)}</Text>}
      <Text variant="secondary">
        {direction} {size} {holding.option ? (size === '1' ? 'contract' : 'contracts') : (size === '1' ? 'share' : 'shares')}
        {holding.form === 'cfd' ? ' · CFD' : ''}
      </Text>
      <Text variant="secondary">Value {moneyOrUnknown(value, holding.currency)}</Text>
      <Text variant="secondary" tone={result === null || result === 0 ? 'inkMuted' : result > 0 ? 'gain' : 'loss'}>
        Profit or loss {moneyOrUnknown(result, holding.currency, { sign: true })}
      </Text>
    </View>
  );
}

export function StockHoldings({ code, facts }: { code: string; facts?: StockFacts }) {
  const accounts = useBookAccounts();
  const rows = holdingsFor(accounts.data ?? [], code, facts);

  return (
    <View style={{ gap: space.m }}>
      <Text variant="title" accessibilityRole="header">Your holdings</Text>
      {accounts.isPending ? <Loading /> : accounts.isError ? (
        <>
          <Text accessibilityRole="alert">Couldn’t load your holdings.</Text>
          <StockButton label="Try again" onPress={() => accounts.refetch()} />
        </>
      ) : (
        <>
          {standInSwitch.on() && rows.length > 0 && <Text variant="secondary" tone="inkMuted">Test accounts</Text>}
          {rows.length ? rows.map(({ account, values }) => (
            <View key={account.broker} style={{ gap: space.m, padding: space.m, backgroundColor: color.sunken, borderRadius: radius.row }}>
              <View style={{ gap: space.xs }}>
                <Text weight="semibold">{brokerInfo[account.broker].name}</Text>
                <Text variant="small" tone="inkMuted">Holdings from {dataDate(account.asOf)}</Text>
              </View>
              {values.map((item) => <HoldingValue key={item.holding.id} item={item} />)}
            </View>
          )) : <Text variant="secondary" tone="inkMuted">You have no holdings or options on this stock.</Text>}
        </>
      )}
    </View>
  );
}
