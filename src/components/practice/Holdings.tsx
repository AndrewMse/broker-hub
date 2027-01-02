import { View } from 'react-native';
import { StockButton } from '@/components/stock/StockControls';
import { Text } from '@/components/Text';
import { dataDate, number } from '@/lib/format';
import type { PositionView, SoldView } from '@/practice';
import { color, space } from '@/theme/tokens';
import type { Actions } from './actions';
import { orderHref, reopenedFigures, rollHref } from './present';
import { Buttons, Card, go, Line, Title, Warn } from './ui';
import { dollars, priceText, signed, toneOf } from './words';

function Reopened({ position }: { position: PositionView }) {
  const r = reopenedFigures(position);
  if (!r) return null;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: color.line, paddingTop: space.s, gap: space.xs }}>
      <Text variant="secondary">{`Closed on ${dataDate(r.closedAt)}, then opened again.`}</Text>
      <Line label="The closed one made" value={signed(r.closedResult)} tone={toneOf(r.closedResult)} />
      <Line label="Both together so far" value={signed(r.together)} tone={toneOf(r.together)} />
      {r.breakEven !== null && <Line label="Even at a price of" value={priceText(r.breakEven)} />}
      {r.noBreakEven && <Text variant="secondary">{r.noBreakEven}</Text>}
      <Text variant="small" weight="regular" tone="inkMuted">
        Counts the fees paid so far, not the fee for the final close.
      </Text>
    </View>
  );
}

const amount = (n: number, unit: string) => `${number(Math.abs(n), 4)} ${unit}${Math.abs(n) === 1 ? '' : 's'}`;

/** Why a position can't be traded now, if it can't. */
function Held({ position, actions }: { position: PositionView; actions: Actions }) {
  if (position.waitingForClose) {
    const h = position.byHand;
    return (
      <>
        <Warn title="Expired">
          {h?.stopped
            ? `${position.instrument.symbol} has had no newer price for a week. You can settle it yourself at the last known price.`
            : h
              ? 'It couldn’t be settled by itself, though the market has traded since. You can settle it yourself at a close before expiry.'
              : 'Waiting for the closing price, then it is settled. How it ended isn’t known yet.'}
        </Warn>
        {h && (
          <>
            <Line label={`${h.stopped ? 'Last known price' : 'Closing price'}, ${dataDate(h.date)}`} value={priceText(h.close)} />
            <StockButton label="Settle by hand" accessibilityLabel={`Settle by hand: ${position.name}`} disabled={actions.busy} onPress={() => actions.askSettle(position)} />
          </>
        )}
      </>
    );
  }
  if (position.frozen) return <Warn title="Frozen after a split">Close it at the last price, at the top of this page.</Warn>;
  return null;
}

const tradable = (p: PositionView) => !p.frozen && !p.waitingForClose;

export function Holdings({ positions, actions }: { positions: PositionView[]; actions: Actions }) {
  if (!positions.length) return null;
  return (
    <View style={{ gap: space.m }}>
      <Title>Shares and options you hold</Title>
      {positions.map((p) => {
        const option = p.instrument.kind === 'option';
        const short = p.qty < 0;
        return (
          <Card key={p.key}>
            <Text weight="semibold">{p.name}</Text>
            <Line label={option ? 'Contracts' : short ? 'Shares sold, to buy back' : 'Shares'} value={amount(p.qty, option ? 'contract' : 'share')} />
            <Line label={short ? 'Average price sold at' : 'Average price paid'} value={priceText(p.average)} />
            {!p.waitingForClose && (
              <>
                <Line
                  label={p.stopped && !p.stopped.worthless && !option ? `Last known price, ${dataDate(p.stopped.date)}` : option ? 'Price now (estimate)' : 'Price now'}
                  value={priceText(p.price)}
                />
                <Line label="Value" value={dollars(p.value)} />
                <Line label="Result before fees" value={signed(p.unrealized)} tone={toneOf(p.unrealized)} />
                <Reopened position={p} />
              </>
            )}
            <Held position={p} actions={actions} />
            {tradable(p) && (
              <Buttons>
                {!option && <StockButton label="Buy or sell" accessibilityLabel={`Buy or sell ${p.name}`} onPress={() => go(orderHref(p.instrument))} />}
                <StockButton
                  label={short ? 'Buy back' : 'Close'}
                  accessibilityLabel={`${short ? 'Buy back' : 'Close'} ${p.name}`}
                  onPress={() => go(orderHref(p.instrument, { close: true }))}
                />
              </Buttons>
            )}
          </Card>
        );
      })}
    </View>
  );
}

function strikeText(s: SoldView) {
  if (s.pastStrike === null) return 'Unknown';
  return s.pastStrike ? 'Yes' : 'No';
}

export function Sold({ sold, actions }: { sold: SoldView[]; actions: Actions }) {
  if (!sold.length) return null;
  return (
    <View style={{ gap: space.m }}>
      <Title>Sold options</Title>
      {sold.map((s) => (
        <Card key={s.key}>
          <Text weight="semibold">{s.name}</Text>
          <Line label="Contracts sold" value={amount(s.contracts, 'contract')} />
          <Line label="Money received" value={dollars(s.received)} />
          {!s.waitingForClose && (
            <>
              <Line label="Cost to buy back (estimate)" value={dollars(s.buyBack)} />
              <Line label="Result before fees" value={signed(s.unrealized)} tone={toneOf(s.unrealized)} />
              <Line label="Days left" value={s.daysLeft === 0 ? 'Expires today' : number(s.daysLeft ?? 0)} />
              <Line
                label={s.stopped && !s.stopped.worthless ? `${s.instrument.symbol} last known price, ${dataDate(s.stopped.date)}` : `${s.instrument.symbol} price now`}
                value={priceText(s.sharePrice)}
              />
              <Line label="Past its strike" value={strikeText(s)} />
            </>
          )}
          {s.sharesMissing > 0 && (
            <Warn title={`${amount(s.sharesMissing, 'share')} missing`}>
              {`You don’t hold all the ${s.instrument.symbol} shares this sold call needs.`}
            </Warn>
          )}
          {!s.waitingForClose && <Reopened position={s} />}
          <Held position={s} actions={actions} />
          {tradable(s) && (
            <Buttons>
              <StockButton label="Buy back" accessibilityLabel={`Buy back ${s.name}`} onPress={() => go(orderHref(s.instrument, { close: true }))} />
              <StockButton label="Roll" accessibilityLabel={`Roll ${s.name}`} onPress={() => go(rollHref(s.instrument))} />
            </Buttons>
          )}
        </Card>
      ))}
    </View>
  );
}
