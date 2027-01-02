import { View } from 'react-native';
import { StockButton } from '@/components/stock/StockControls';
import { Text } from '@/components/Text';
import { dataDate } from '@/lib/format';
import { instrumentName, type PracticeView } from '@/practice';
import { space } from '@/theme/tokens';
import type { Actions } from './actions';
import { frozenStocks, looseOrders, orderTitle, rollHref, stoppedStocks } from './present';
import { Buttons, Card, go, Line, Title, Warn } from './ui';
import { priceText } from './words';

type Props = { view: PracticeView; actions: Actions };

export function Frozen({ view, actions }: Props) {
  const stocks = frozenStocks(view);
  return stocks.map((stock) => (
    <Card key={stock.symbol}>
      <Text weight="semibold" accessibilityRole="header">{`${stock.symbol} is frozen`}</Text>
      <Text variant="secondary">It split in a way that can’t be applied here, so it can’t be traded.</Text>
      <StockButton
        label="Close at the last price"
        accessibilityLabel={`Close ${stock.symbol} at the last price`}
        disabled={actions.busy}
        onPress={() => actions.askCloseFrozen(stock)}
      />
    </Card>
  ));
}

export function Stopped({ view, actions }: Props) {
  return stoppedStocks(view).map((stock) => (
    <Card key={stock.symbol}>
      <Text weight="semibold" accessibilityRole="header">{stock.last.worthless ? `${stock.symbol} is priced at almost nothing` : `${stock.symbol} has stopped trading`}</Text>
      <Text variant="secondary">
        {stock.last.worthless
          ? 'It is priced at less than $0.0001 a share, too little to trade. You can close it at nothing.'
          : `There has been no newer price since ${dataDate(stock.last.date)}. You can close it at that last known price.`}
      </Text>
      <Line
        label={`${stock.last.worthless ? 'Price' : 'Last known price'}, ${dataDate(stock.last.date)}`}
        value={stock.last.worthless ? 'Under $0.0001' : priceText(stock.last.price)}
      />
      <StockButton
        label="Close by hand"
        accessibilityLabel={`Close ${stock.symbol} by hand at its last known price`}
        disabled={actions.busy}
        onPress={() => actions.askCloseStopped(stock)}
      />
    </Card>
  ));
}

export function Rolls({ view }: { view: PracticeView }) {
  if (!view.rolls.length) return null;
  return (
    <View style={{ gap: space.m }}>
      <Title>Rolls that stopped part way</Title>
      {view.rolls.map(({ roll, step, buy, sell }) => {
        const old = buy ? instrumentName(buy.instrument) : roll.sell.instrument.symbol;
        return (
          <Card key={roll.id}>
            <Text weight="semibold">{`Roll of ${old}`}</Text>
            <Text variant="secondary">
              {step === 'boughtBack'
                ? 'The old option was bought back, but the new one isn’t sold.'
                : 'Nothing has been bought back yet.'}
            </Text>
            <Line label="New option to sell" value={instrumentName(roll.sell.instrument)} />
            {sell?.problem && <Text variant="secondary">{sell.problem.message}</Text>}
            <StockButton label="Continue the roll" accessibilityLabel={`Continue the roll of ${old}`} onPress={() => go(rollHref(roll.id))} />
          </Card>
        );
      })}
    </View>
  );
}

export function Unfinished({ view, actions }: Props) {
  const orders = looseOrders(view);
  if (!orders.length) return null;
  return (
    <View style={{ gap: space.m }}>
      <Title>Unfinished orders</Title>
      <Text variant="secondary" tone="inkMuted">
        You confirmed these, but the app closed before they ran. Nothing was traded.
      </Text>
      {orders.map((o) => {
        const title = orderTitle(o, instrumentName(o.instrument));
        return (
          <Card key={o.id}>
            <Text weight="semibold">{title}</Text>
            <Line label="Confirmed" value={dataDate(o.at)} />
            {o.limit !== null && <Line label="Your price" value={priceText(o.limit)} />}
            <Buttons>
              <StockButton label="Try again" accessibilityLabel={`Try again: ${title}`} disabled={actions.busy} onPress={() => void actions.retry(o)} />
              <StockButton label="Cancel order" accessibilityLabel={`Cancel order: ${title}`} disabled={actions.busy} onPress={() => void actions.cancel(o)} />
            </Buttons>
          </Card>
        );
      })}
    </View>
  );
}

export function Waiting({ view, actions }: Props) {
  if (!view.waiting.length) return null;
  return (
    <View style={{ gap: space.m }}>
      <Title>Waiting orders</Title>
      <Text variant="secondary" tone="inkMuted">
        They are checked only while the app is open.
      </Text>
      {view.paused && (
        <Warn title="Practice trading is paused">
          Orders that would open or add to something are held, not cancelled. Orders that only close something you hold can still fill.
        </Warn>
      )}
      {view.waiting.map((o) => {
        const title = orderTitle(o, instrumentName(o.instrument));
        const blocked = view.positions.some((p) => p.instrument.symbol === o.instrument.symbol && p.waitingForClose);
        return (
          <Card key={o.id}>
            <Text weight="semibold">{title}</Text>
            <Line label={o.side === 'buy' ? 'Buys at' : 'Sells at'} value={`${priceText(o.limit)} ${o.side === 'buy' ? 'or less' : 'or more'}`} />
            <Line label={o.instrument.kind === 'option' ? 'Price now (estimate)' : 'Price now'} value={priceText(o.price)} />
            {o.oldSince && <Text variant="secondary">{`That price is from ${dataDate(o.oldSince)}, too old to fill at. The order waits for a newer one.`}</Text>}
            {blocked && <Text variant="secondary">{`Held until the expired ${o.instrument.symbol} option is settled.`}</Text>}
            <StockButton label="Cancel order" accessibilityLabel={`Cancel order: ${title}`} disabled={actions.busy} onPress={() => void actions.cancel(o)} />
          </Card>
        );
      })}
    </View>
  );
}

export function Notices({ view, actions }: Props) {
  if (!view.notices.length) return null;
  return (
    <View style={{ gap: space.m }}>
      <Title>Notices</Title>
      {[...view.notices].reverse().map((n) => (
        <Card key={n.id}>
          <Text variant="secondary" tone="inkMuted">
            {dataDate(n.at)}
          </Text>
          <Text>{n.message}</Text>
          <StockButton label="Dismiss" accessibilityLabel={`Dismiss the notice: ${n.message}`} disabled={actions.busy} onPress={() => void actions.dismiss(n.id)} />
        </Card>
      ))}
    </View>
  );
}
