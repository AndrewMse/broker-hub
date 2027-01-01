import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Choice, Choices, Expiry, Field, NumberField, useNumberField } from '@/components/find/Controls';
import { StockPicker } from '@/components/find/StockPicker';
import { Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { expiries } from '@/find/dates';
import { useFindAccounts } from '@/find/queries';
import { newYorkDay } from '@/logic/options';
import { instrumentName, multiplierOf, practice, type Instrument, type Problem, type Side } from '@/practice';
import { amountText, moneyText } from '@/practice/instruments';
import { deps, useNow } from './deps';
import { createOrderFlow, type Draft, type OrderStep, type Reviewed } from './order-flow';
import type { readParams } from './params';
import { momentText, moneyLines, StockLine, StrikeChoice, useStrike } from './parts';
import { Action, Card, leaveSheet, Line, Result, Sheet, Warn } from './ui';
import { atExpiry, closeTitle, madeText, orderTitle, priceText, resultWords, totalLabel, wayForward } from './words';

type Params = ReturnType<typeof readParams>;
type Kind = 'share' | 'put' | 'call';

interface Closing {
  instrument: Instrument;
  side: Side;
  held: number;
  qty: number;
}

/** `restart` opens the sheet afresh, reading again what is held. */
export function OrderSheet({ params }: { params: Params }) {
  const [round, setRound] = useState(0);
  const restart = () => setRound((n) => n + 1);
  return params.close ? <CloseOrder key={round} params={params} restart={restart} /> : <OrderForm key={round} params={params} restart={restart} />;
}

function CloseOrder({ params, restart }: { params: Params; restart: () => void }) {
  const instrument: Instrument | null = !params.symbol
    ? null
    : !params.option
      ? { kind: 'share', symbol: params.symbol }
      : params.right && params.strike && params.expiry
        ? { kind: 'option', symbol: params.symbol, right: params.right, strike: params.strike, expiry: params.expiry }
        : null;
  const held = useQuery({
    queryKey: ['practiceClosable', instrument],
    enabled: !!instrument,
    queryFn: () => practice.closable(instrument!),
    gcTime: 0,
    staleTime: Infinity,
  });
  if (instrument && held.data && held.data.qty > 0) {
    return <OrderForm params={params} restart={restart} closing={{ instrument, ...held.data }} />;
  }
  return (
    <Sheet title="Close" step="closing" busy={false}>
      {!instrument ? (
        <Result title="Nothing to close">This link doesn’t say what to close. Open it from the practice page.</Result>
      ) : held.isPending ? (
        <Loading />
      ) : held.isError ? (
        <>
          <Result title="Couldn’t read the practice account">Nothing was placed.</Result>
          <Action label="Try again" onPress={() => void held.refetch()} />
        </>
      ) : (
        <Result title="Nothing left to close">
          {held.data.held === 0
            ? `You don’t hold ${instrumentName(instrument)}.`
            : `All of ${instrumentName(instrument)} is already in orders waiting for their price. Cancel one on the practice page first.`}
        </Result>
      )}
      <Action second label="Done" onPress={leaveSheet} />
    </Sheet>
  );
}

function OrderForm({ params, closing, restart }: { params: Params; closing?: Closing; restart: () => void }) {
  const [flow] = useState(() => createOrderFlow(deps));
  const at = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
  const now = useNow();
  const accounts = useFindAccounts();

  const [symbol, setSymbol] = useState(closing?.instrument.symbol ?? params.symbol);
  const [kind, setKind] = useState<Kind>(params.option ? (params.right ?? 'put') : 'share');
  const [chosenSide, setChosenSide] = useState<Side | null>(params.side);
  const [date, setDate] = useState(params.expiry);
  const [atPrice, setAtPrice] = useState(false);
  const [reason, setReason] = useState('');
  const strike = useStrike(params.strike);
  const count = useNumberField('', 0.000001, kind !== 'share');
  const limit = useNumberField('', 0.0001);
  const edit = () => flow.edit();

  // Selling is the usual thing to do with an option, buying with a share
  const side: Side = closing?.side ?? chosenSide ?? (kind === 'share' ? 'buy' : 'sell');
  const dates = expiries(now);
  if (params.expiry > newYorkDay(now) && !dates.includes(params.expiry)) dates.unshift(params.expiry);
  dates.sort();
  const inAMonth = newYorkDay(new Date(now.getTime() + 28 * 86_400_000));
  const expiry = dates.includes(date) ? date : (dates.find((day) => day >= inAMonth) ?? dates[0] ?? '');

  const instrument: Instrument | null =
    closing?.instrument ??
    (!symbol
      ? null
      : kind === 'share'
        ? { kind: 'share', symbol }
        : strike.value === null
          ? null
          : { kind: 'option', symbol, right: kind, strike: strike.value, expiry });
  const usual = closing ? closing.qty : kind === 'share' ? null : 1;
  const qty = count.empty ? usual : count.value;
  const price = atPrice ? limit.value : null;

  const missing = !symbol
    ? 'Choose a stock.'
    : !instrument
      ? 'Choose the price you agree on.'
      : qty === null
        ? `Enter how many ${instrument.kind === 'share' ? 'shares' : 'contracts'}.`
        : atPrice && price === null
          ? 'Enter your price per share.'
          : '';
  const draft: Draft | null = missing ? null : { instrument: instrument!, side, qty: qty!, limit: price, closeOnly: !!closing, reason };

  const title = closing ? closeTitle(closing.held) : kind === 'share' ? 'Practice shares' : 'Practice option';
  const editing = at.step === 'edit' || at.step === 'checking';
  const field = (own: ReturnType<typeof useNumberField>) => ({
    ...own,
    setText: (text: string) => { own.setText(text); edit(); },
    confirm: (n: number) => { own.confirm(n); edit(); },
  });

  return (
    <Sheet title={title} step={at.step} busy={at.step === 'sending'}>
      {editing && (
        <>
          {symbol ? <StockLine symbol={symbol} /> : null}
          {!closing && !params.symbol && <StockPicker accounts={accounts.data} onPick={(code) => { setSymbol(code); edit(); }} />}
          {closing ? (
            <Text>{`${closing.held < 0 ? 'You sold' : 'You hold'} ${amountText(Math.abs(closing.held))} of ${instrumentName(closing.instrument)}.`}</Text>
          ) : (
            <>
              <Choices>
                {(['share', 'put', 'call'] as const).map((k) => (
                  <Choice key={k} selected={kind === k} onPress={() => { setKind(k); setChosenSide(null); count.setText(''); edit(); }}>
                    {{ share: 'Shares', put: 'Put', call: 'Call' }[k]}
                  </Choice>
                ))}
              </Choices>
              <Choices>
                {(['buy', 'sell'] as const).map((s) => (
                  <Choice key={s} selected={side === s} onPress={() => { setChosenSide(s); edit(); }}>
                    {s === 'buy' ? 'Buy' : 'Sell'}
                  </Choice>
                ))}
              </Choices>
              {kind !== 'share' && (
                <Text variant="secondary" tone="inkMuted">
                  {kind === 'put' ? 'A put is a deal to buy' : 'A call is a deal to sell'} 100 shares at an agreed price, if the stock is{' '}
                  {kind === 'put' ? 'below' : 'above'} it on the expiry date. Selling one pays you now; buying one costs you now.
                </Text>
              )}
              {kind !== 'share' && symbol && (
                <>
                  <StrikeChoice symbol={symbol} right={kind} strike={strike} onChange={edit} />
                  <Expiry dates={dates} value={expiry} onChange={(d) => { setDate(d); edit(); }} />
                </>
              )}
            </>
          )}
          <NumberField
            label={instrument?.kind === 'option' || (!closing && kind !== 'share') ? 'Number of contracts (1 is 100 shares)' : 'Number of shares'}
            field={field(count)}
            fallback={usual === null ? 'Enter how many.' : closing ? `All of it: ${amountText(usual)}.` : `Using ${usual}.`}
          />
          <Text weight="semibold">When</Text>
          <Choices>
            <Choice selected={!atPrice} onPress={() => { setAtPrice(false); edit(); }}>Now</Choice>
            <Choice selected={atPrice} onPress={() => { setAtPrice(true); edit(); }}>At my price or better</Choice>
          </Choices>
          {atPrice && (
            <NumberField
              label={side === 'buy' ? 'Most you will pay per share' : 'Least you will take per share'}
              field={field(limit)}
              fallback="The order waits for this price. It is checked while the app is open."
            />
          )}
          <Field label="Why? (optional, for your journal)" value={reason} onChange={(text) => { setReason(text.slice(0, 40)); edit(); }} />
          {missing ? <Text variant="secondary">{missing}</Text> : null}
          <Action
            label={at.step === 'checking' ? 'Checking…' : 'Review'}
            disabled={!draft || at.step === 'checking'}
            onPress={() => draft && void flow.review(draft)}
          />
        </>
      )}
      <Outcome at={at} flow={flow} closing={!!closing} restart={restart} />
    </Sheet>
  );
}

function Outcome({ at, flow, closing, restart }: { at: OrderStep; flow: ReturnType<typeof createOrderFlow>; closing: boolean; restart: () => void }) {
  switch (at.step) {
    case 'edit':
    case 'checking':
      return null;
    case 'review':
    case 'sending':
      return <Review review={at.review} sending={at.step === 'sending'} flow={flow} closing={closing} restart={restart} />;
    case 'stopped':
      return (
        <>
          <Result title="Not placed">{`${at.problem.message} ${wayForward(at.problem)}`.trim()}</Result>
          <WayForward problem={at.problem} draft={at.draft} flow={flow} restart={restart} />
        </>
      );
    case 'pending':
      return (
        <>
          <Result title="Not placed yet">Your order was saved, but it didn’t run. Nothing was traded.</Result>
          <Action label="Try again" onPress={() => void flow.sendAgain()} />
          <Action second label="Remove it and change the order" onPress={() => void flow.discard()} />
        </>
      );
    case 'unknown':
      return (
        <>
          <Result title="Not known yet">
            The practice account couldn’t be read, so it isn’t known whether this was placed. Check before you place it again.
          </Result>
          <Action label="Check again" onPress={() => void flow.checkResult()} />
          <Action second label="Close" onPress={leaveSheet} />
        </>
      );
    case 'done': {
      const words = resultWords(at.outcome);
      return (
        <>
          <Result title={words.title}>{words.text}</Result>
          <Action label="Done" onPress={leaveSheet} />
        </>
      );
    }
  }
}

/** What to offer under a problem: try again, change the order, or close a frozen stock. */
function WayForward({ problem, draft, flow, restart }: { problem: Problem; draft: Draft; flow: ReturnType<typeof createOrderFlow>; restart: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const again = ['noPrices', 'noEstimate', 'waitingForExpiry'].includes(problem.code);

  async function retry() {
    setBusy(true);
    // Settles what has expired, which a preview alone doesn't
    if (problem.code === 'waitingForExpiry') await practice.catchUp().catch(() => {});
    setBusy(false);
    await flow.review(draft);
  }

  async function closeAll() {
    setAsking(false);
    setBusy(true);
    const done = await practice.closeFrozen(draft.instrument.symbol).catch(() => null);
    setBusy(false);
    setSaid(done?.ok ? `Closed everything of ${draft.instrument.symbol} at its latest price.` : (done?.problem.message ?? 'Nothing was closed. Try again.'));
  }

  return (
    <>
      {again && <Action label={busy ? 'Trying…' : 'Try again'} disabled={busy} onPress={() => void retry()} />}
      {problem.code === 'frozen' && !said && <Action label={busy ? 'Closing…' : 'Close everything of this stock'} disabled={busy} onPress={() => setAsking(true)} />}
      {said ? <Text accessibilityRole="alert">{said}</Text> : null}
      {/* After a split the number held has changed, so the sheet reads it again */}
      <Action second label="Change the order" disabled={busy} onPress={problem.code === 'split' ? restart : () => flow.edit()} />
      <ConfirmDialog
        visible={asking}
        title={`Close everything of ${draft.instrument.symbol}?`}
        message="Every practice share and option of this stock is closed at its latest price. This can’t be undone."
        choices={[{ label: 'Close it all', onPress: () => void closeAll() }]}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

function Review({ review, sending, flow, closing, restart }: {
  review: Reviewed; sending: boolean; flow: ReturnType<typeof createOrderFlow>; closing: boolean; restart: () => void;
}) {
  const { draft, preview, moved } = review;
  const i = draft.instrument;
  const heading = orderTitle(i, draft.side, draft.qty, closing);
  // A second tap on "Review" lands here: the button shows as ready once it can act
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 600);
    return () => clearTimeout(timer);
  }, []);

  if (preview.problem) {
    const refusal = !['noPrices', 'noEstimate', 'waitingForExpiry', 'split'].includes(preview.problem.code);
    return (
      <>
        <Result title={refusal ? 'This order would be refused' : 'Can’t be placed now'}>
          {`${preview.problem.message} ${wayForward(preview.problem)}`.trim()}
        </Result>
        <Text variant="secondary">{`${heading}. Nothing was placed.`}</Text>
        <WayForward problem={preview.problem} draft={draft} flow={flow} restart={restart} />
      </>
    );
  }

  const { amount, fee, price } = preview;
  const total = amount === null ? null : draft.side === 'buy' ? amount + fee : amount - fee;
  const good = draft.limit !== null && price !== null && (draft.side === 'buy' ? price <= draft.limit : price >= draft.limit);
  const held = moneyLines(preview);
  const ending = atExpiry(i, draft.side, preview, draft.qty);

  return (
    <>
      <Result title={heading} />
      {moved && (
        <Warn title="The price moved">
          {`It was ${priceText(moved.from)} a share and is now ${priceText(moved.to)}. Nothing was placed. Confirm again if this price is right.`}
        </Warn>
      )}
      <Card>
        <Line label="When" value={draft.limit === null ? 'Now' : good ? 'Now: the price is already good enough' : `Waits for ${priceText(draft.limit)} a share`} />
        <Line label={i.kind === 'option' ? 'Option price now, per share' : 'Price now, per share'} value={price === null ? 'Unknown' : priceText(price)} />
        {i.kind === 'option' && <Line label="Share price now" value={preview.sharePrice === null ? 'Unknown' : priceText(preview.sharePrice)} />}
        <Line label="Share price from" value={review.at ? momentText(review.at) : 'Time not known'} />
        {draft.limit !== null && <Line label="Your price" value={priceText(draft.limit)} />}
        <Line label={draft.limit === null ? 'Before the fee, about' : 'Before the fee, at your price'} value={amount === null ? 'Unknown' : moneyText(amount)} />
        <Line label="Fee" value={moneyText(fee)} />
        <Line label={totalLabel(draft.side, draft.limit)} value={total === null ? 'Unknown' : moneyText(total)} />
        {review.result !== null && <Line label="Closing this, after the fee" value={madeText(review.result)} />}
      </Card>
      <Card title="Set aside">
        {held.setAside && <Line label="Money kept for sold puts" value={held.setAside} />}
        <Line label="Money free to use" value={held.free} />
        {i.kind === 'option' && i.right === 'call' && draft.side === 'sell' && preview.openingQty > 0 && (
          <Line label="Shares held back for this" value={`${amountText(preview.openingQty * multiplierOf(i))} of ${amountText(preview.freeShares)} free`} />
        )}
      </Card>
      {ending ? (
        <Card title="At expiry">
          <Text variant="secondary">{ending}</Text>
        </Card>
      ) : null}
      {preview.warning && <Warn title="Check this">{preview.warning.message}</Warn>}
      {i.kind === 'option' && (
        <Text variant="secondary" tone="inkMuted">
          Option prices are estimates from the share price and how much it moved over the past year, not real market quotes.
        </Text>
      )}
      <Action label={sending ? 'Placing…' : 'Confirm'} disabled={sending || !ready} onPress={() => void flow.confirm()} />
      {!sending && <Action second label="Change the order" onPress={() => flow.edit()} />}
    </>
  );
}
