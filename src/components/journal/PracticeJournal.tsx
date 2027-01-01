import { Card } from '@/components/practice-order/ui';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { dataDate } from '@/lib/format';
import { newYorkDay } from '@/logic/options';
import { instrumentName, practice, type Trade } from '@/practice';
import { Summary } from './Summary';
import { TradeCard } from './TradeCard';
import { TradeList } from './TradeList';
import { useLoad } from './use-load';
import { count } from './words';

const day = (at: string) => newYorkDay(new Date(at));

function details(t: Trade) {
  const opened = day(t.opened);
  const closed = day(t.closed!);
  const size = Number(t.size.toFixed(4));
  const unit = count(size, t.instrument.kind === 'option' ? 'contract' : 'share');
  return [
    opened === closed ? `Opened and closed ${dataDate(closed)}` : `Opened ${dataDate(opened)}, closed ${dataDate(closed)}`,
    `${unit} ${t.short ? 'sold first, then bought back' : 'bought, then sold'}`,
  ];
}

export function PracticeJournal() {
  const { data, failed, retry } = useLoad(practice.trades, practice.subscribe);
  if (!data) return failed ? <LoadError what="the practice journal" onRetry={retry} /> : <Loading />;

  const finished = data.filter((t) => t.closed).sort((a, b) => b.closed!.localeCompare(a.closed!));
  const open = data.length - finished.length;
  return (
    <>
      <Text variant="secondary" tone="inkMuted">
        Practice money only. None of this is a real result.
      </Text>
      {failed && <Text accessibilityRole="alert">The journal couldn’t be read again. This may be out of date.</Text>}
      {open > 0 && <Text variant="secondary">{`${count(open, 'trade')} still open. A trade appears here once it is closed.`}</Text>}
      {finished.length === 0 ? (
        <Card title="No finished practice trades yet">
          <Text variant="secondary">A trade appears here once you have closed it, with its result, your reason and your note.</Text>
        </Card>
      ) : (
        <>
          <Summary trades={finished.map((t) => ({ on: day(t.closed!), amount: t.result, reason: t.reason }))} currency="USD" fees="After fees." />
          <TradeList
            items={finished}
            render={(t) => (
              <TradeCard
                key={t.key}
                name={instrumentName(t.instrument)}
                details={details(t)}
                amount={t.result}
                currency="USD"
                reason={t.reason}
                note={t.note}
                exitNote={t.exitNote}
                onSave={(reason, note) => practice.setNote(t.key, reason, note)}
              />
            )}
          />
        </>
      )}
    </>
  );
}
