import { router } from 'expo-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Expiry, Field } from '@/components/find/Controls';
import { Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { expiries } from '@/find/dates';
import { dayName, moneyText, quantityText } from '@/practice/instruments';
import { instrumentName, practice } from '@/practice';
import { newYorkDay } from '@/logic/options';
import { deps, useNow, useOnce } from './deps';
import type { readParams } from './params';
import { momentText, moneyLines, StockLine, StrikeChoice, useStrike } from './parts';
import { createRollFlow, type OptionInstrument, type RollFlow, type RollReview } from './roll-flow';
import { Action, Card, leaveSheet, Line, Result, Sheet, Warn } from './ui';
import { atExpiry, differenceText, madeText, orderTitle, priceText, resultWords, wayForward } from './words';

type Params = ReturnType<typeof readParams>;

export function RollSheet({ params }: { params: Params }) {
  if (params.id) return <Rolling carryOn={params.id} />;
  const { symbol, right, strike, expiry } = params;
  if (!symbol || !right || !strike || !expiry) {
    return (
      <Sheet title="Roll" step="bad" busy={false}>
        <Result title="Nothing to roll">Open a roll from a sold option on the practice page.</Result>
        <Action label="Done" onPress={leaveSheet} />
      </Sheet>
    );
  }
  return <NewRoll old={{ kind: 'option', symbol, right, strike, expiry }} />;
}

/** Reads how many are sold before a roll can start. */
function NewRoll({ old }: { old: OptionInstrument }) {
  const held = useOnce(() => practice.closable(old));
  if (held.data && held.data.held < 0 && held.data.qty > 0) return <Rolling old={old} qty={held.data.qty} />;
  return (
    <Sheet title="Roll" step="held" busy={false}>
      {held.failed ? (
        <>
          <Result title="Couldn’t read the practice account">Nothing was placed.</Result>
          <Action label="Try again" onPress={held.retry} />
        </>
      ) : !held.data ? (
        <Loading />
      ) : (
        <Result title="Nothing to roll">
          {held.data.held < 0
            ? `An order waiting for its price already buys back ${instrumentName(old)}. Cancel it on the practice page first.`
            : `You haven’t sold ${instrumentName(old)}.`}
        </Result>
      )}
      <Action second label="Done" onPress={leaveSheet} />
    </Sheet>
  );
}

function Rolling({ old, qty, carryOn }: { old?: OptionInstrument; qty?: number; carryOn?: string }) {
  const [flow] = useState(() => createRollFlow(deps, carryOn));
  const at = useSyncExternalStore(flow.subscribe, flow.get, flow.get);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  return (
    <Sheet title="Roll" step={at.step} busy={at.step === 'sending'}>
      {old && qty && (at.step === 'edit' || at.step === 'checking') ? (
        <NewSale flow={flow} old={old} symbol={old.symbol} right={old.right} usualStrike={old.strike} qty={qty} checking={at.step === 'checking'} chosen={chosen} onChoose={setChosen} />
      ) : null}
      {!old && at.step === 'checking' && <Loading />}
      {at.step === 'half' && <Half flow={flow} at={at} chosen={chosen} onChoose={setChosen} />}
      {(at.step === 'review' || at.step === 'sending') && <Review flow={flow} review={at.review} sending={at.step === 'sending'} />}
      {at.step === 'stopped' && (
        <>
          <Result title="Not placed">{`${at.problem.message} ${wayForward(at.problem)}`.trim()}</Result>
          <Steps bought={at.half} />
          <Action label="Try again" onPress={() => flow.edit()} />
          {at.half && <Leave flow={flow} />}
          {!at.half && <Action second label="Close" onPress={leaveSheet} />}
        </>
      )}
      {at.step === 'pending' && (
        <>
          <Result title="Not placed yet">Your roll was saved, but the buy back didn’t run.</Result>
          <Steps bought={false} />
          <Action label="Try again" onPress={() => void flow.sendAgain()} />
          <Action second label="Remove the roll" onPress={() => void flow.leave()} />
        </>
      )}
      {at.step === 'unknown' && (
        <>
          <Result title="Not known yet">
            The practice account couldn’t be read, so it isn’t known which steps went through. Check before you roll again.
          </Result>
          <Action label="Check again" onPress={() => void flow.checkResult()} />
          <Action second label="Close" onPress={leaveSheet} />
        </>
      )}
      {at.step === 'done' && (
        <>
          <Result title={at.sell.status === 'filled' ? 'Rolled' : 'Bought back, sale waiting'}>
            {resultWords({ status: at.sell.status === 'filled' ? 'filled' : 'waiting', problem: null, order: at.sell }).text}
          </Result>
          <Steps bought sold={at.sell.status === 'filled' ? 'done' : 'waiting for its price'} />
          <Action label="Done" onPress={leaveSheet} />
        </>
      )}
      {at.step === 'left' && (
        <>
          <Result title="Roll left">If the old option was bought back it stays closed. Nothing new was sold.</Result>
          <Action label="Done" onPress={leaveSheet} />
        </>
      )}
      {at.step === 'notStarted' && (
        <>
          <Result title="Nothing was bought back">This roll stopped before its first step. Nothing was traded.</Result>
          <Steps bought={false} />
          {at.old && (
            <Action
              label="Start again"
              onPress={() => {
                const { symbol, right, strike, expiry } = at.old!;
                void flow.leave().then(() => router.replace({ pathname: '/practice/roll', params: { symbol, right, strike: String(strike), expiry } }));
              }}
            />
          )}
          <Action second label="Remove the roll" onPress={() => void flow.leave()} />
        </>
      )}
      {at.step === 'gone' && (
        <>
          <Result title="Nothing to carry on">There is no unfinished roll here. Look at the practice page.</Result>
          <Action label="Done" onPress={leaveSheet} />
        </>
      )}
    </Sheet>
  );
}

function Steps({ bought, sold }: { bought: boolean; sold?: string }) {
  return (
    <Card>
      <Line label="1. Buy back the old option" value={bought ? 'done' : 'not done'} />
      <Line label="2. Sell the new option" value={sold ?? 'not done'} />
    </Card>
  );
}

/** Leaving after the buy back asks first. */
function Leave({ flow }: { flow: RollFlow }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Action second label="Leave it" onPress={() => setAsking(true)} />
      <ConfirmDialog
        visible={asking}
        title="Leave the roll?"
        message="The old option stays bought back and no new one is sold."
        choices={[{ label: 'Leave it', onPress: () => { setAsking(false); void flow.leave(); } }]}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

type Chosen = { strike: number; expiry: string; reason: string };
type Keeps = { chosen: Chosen | null; onChoose: (chosen: Chosen) => void };

function Half({ flow, at, ...keeps }: { flow: RollFlow; at: Extract<ReturnType<RollFlow['get']>, { step: 'half' }> } & Keeps) {
  const { sale, qty, problem, moved } = at;
  return (
    <>
      <Result title="Only the buy back went through">The old option is closed. No new one was sold.</Result>
      <Steps bought />
      {moved ? (
        <Warn title="The price moved">{`The new option was ${priceText(moved.from)} a share and is now ${priceText(moved.to)}. Look at the sale again.`}</Warn>
      ) : problem ? (
        <Warn title="Why the sale wasn’t made">{problem.message}</Warn>
      ) : null}
      <NewSale flow={flow} old={null} symbol={sale.symbol} right={sale.right} usualStrike={sale.strike} usualExpiry={sale.expiry} qty={qty} {...keeps} />
      <Leave flow={flow} />
    </>
  );
}

/** The new expiry and agreed price. `old` is null once it has been bought back. */
function NewSale({ flow, old, symbol, right, usualStrike, usualExpiry, qty, checking, chosen, onChoose }: {
  flow: RollFlow; old: OptionInstrument | null; symbol: string; right: OptionInstrument['right'];
  usualStrike: number; usualExpiry?: string; qty: number; checking?: boolean;
} & Keeps) {
  const now = useNow();
  const [date, setDate] = useState(chosen?.expiry ?? usualExpiry ?? '');
  const [reason, setReason] = useState(chosen?.reason ?? '');
  const strike = useStrike(chosen?.strike ?? usualStrike);
  const dates = expiries(now, old?.expiry ?? '');
  if (date > newYorkDay(now) && !dates.includes(date)) dates.unshift(date);
  dates.sort();
  const later = newYorkDay(new Date((old ? Math.max(Date.parse(old.expiry), now.getTime()) : now.getTime()) + 28 * 86_400_000));
  const expiry = dates.includes(date) ? date : (dates.find((day) => day >= later) ?? dates.at(-1) ?? '');
  const edit = () => flow.edit();

  return (
    <>
      <StockLine symbol={symbol} />
      {old && (
        <Text>
          {`You sold ${quantityText(old, qty)}. Rolling buys ${qty === 1 ? 'it' : 'them'} back and then sells a later one. If the sale then fails, you are left with neither.`}
        </Text>
      )}
      <Text weight="semibold">New expiry</Text>
      <Expiry dates={dates} value={expiry} onChange={(d) => { setDate(d); edit(); }} />
      <StrikeChoice symbol={symbol} right={right} strike={strike} onChange={edit} />
      <Field label="Why? (optional, for your journal)" value={reason} onChange={(text) => { setReason(text.slice(0, 40)); edit(); }} />
      <Action
        label={checking ? 'Checking…' : old ? 'Review roll' : 'Review the sale'}
        disabled={checking || strike.value === null || !expiry}
        onPress={() => {
          onChoose({ strike: strike.value!, expiry, reason });
          void flow.review({ old, next: { kind: 'option', symbol, right, strike: strike.value!, expiry }, qty, reason });
        }}
      />
    </>
  );
}

function Review({ flow, review, sending }: { flow: RollFlow; review: RollReview; sending: boolean }) {
  const { draft, buy, sell, moved } = review;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), 600);
    return () => clearTimeout(timer);
  }, []);
  const problem = buy?.problem ?? sell.problem;

  if (problem) {
    return (
      <>
        <Result title={buy?.problem ? 'The buy back can’t be made' : 'The sale can’t be made'}>
          {`${problem.message} ${wayForward(problem)}`.trim()}
        </Result>
        <Text variant="secondary">Nothing was placed.</Text>
        <Action label="Change the roll" onPress={() => flow.edit()} />
        <Action second label="Check again" onPress={() => void practice.catchUp().catch(() => {}).then(() => flow.review(draft))} />
      </>
    );
  }

  const cost = buy?.amount ?? null;
  const income = sell.amount;
  // The sale's figures start after the buy back: show them from what is held back today
  const held = moneyLines(buy ? { ...sell, setAside: buy.setAside, freeCash: buy.freeCash } : sell);
  const ending = atExpiry(draft.next, 'sell', sell, draft.qty);

  return (
    <>
      <Result title={draft.old ? 'Check the roll' : 'Check the sale'} />
      {moved && (
        <Warn title="The price moved">
          {`The ${moved.of === 'buy' ? 'old' : 'new'} option was ${priceText(moved.from)} a share and is now ${priceText(moved.to)}. Nothing was placed. Confirm again if this price is right.`}
        </Warn>
      )}
      {draft.old && buy && (
        <Card title={`1. ${orderTitle(draft.old, 'buy', draft.qty, true)}`}>
          <Line label="Price now, per share" value={buy.price === null ? 'Unknown' : priceText(buy.price)} />
          <Line label="Buying back costs about" value={cost === null ? 'Unknown' : moneyText(cost)} />
          <Line label="Fee" value={moneyText(buy.fee)} />
          {review.result !== null && <Line label="Closing this, after the fee" value={madeText(review.result)} />}
        </Card>
      )}
      <Card title={`${draft.old ? '2. ' : ''}${orderTitle(draft.next, 'sell', draft.qty, false)}`}>
        <Line label="Price now, per share" value={sell.price === null ? 'Unknown' : priceText(sell.price)} />
        <Line label="The new sale pays about" value={income === null ? 'Unknown' : moneyText(income)} />
        <Line label="Fee" value={moneyText(sell.fee)} />
      </Card>
      <Card>
        {buy && cost !== null && income !== null && (
          <Line label="Difference, after both fees" value={differenceText(income - cost - buy.fee - sell.fee)} />
        )}
        {held.setAside && <Line label="Money kept for sold puts" value={held.setAside} />}
        <Line label="Money free to use" value={held.free} />
        <Line label="Share price now" value={sell.sharePrice === null ? 'Unknown' : priceText(sell.sharePrice)} />
        <Line label="Share price from" value={review.at ? momentText(review.at) : 'Time not known'} />
        <Line label="New expiry" value={dayName(draft.next.expiry)} />
      </Card>
      {ending ? (
        <Card title="At expiry">
          <Text variant="secondary">{ending}</Text>
        </Card>
      ) : null}
      {sell.warning && <Warn title="Check this">{sell.warning.message}</Warn>}
      <Text variant="secondary" tone="inkMuted">
        Option prices are estimates from the share price and how much it moved over the past year, not real market quotes.
      </Text>
      <Action label={sending ? 'Placing…' : draft.old ? 'Confirm roll' : 'Confirm sale'} disabled={sending || !ready} onPress={() => void flow.confirm()} />
      {!sending && <Action second label="Change" onPress={() => flow.edit()} />}
    </>
  );
}
