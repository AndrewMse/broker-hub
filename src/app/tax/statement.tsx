import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useDataMode } from '@/api/mode';
import { Panel } from '@/components/Section';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { useTaxRecords } from '@/components/tax/hooks';
import { correctionLine, longDate } from '@/components/tax/presentation';
import { Line, TaxAction, TaxPage } from '@/components/tax/ui';
import { shortDate } from '@/lib/format';
import { pickStatement, tax } from '@/tax/app';
import { StatementError, type StatementPreview } from '@/tax/statement';
import { space } from '@/theme/tokens';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shown = 20;

export default function StatementScreen() {
  const mode = useDataMode();
  const records = useTaxRecords();
  const [preview, setPreview] = useState<StatementPreview>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed?: boolean }>();

  async function pick() {
    setBusy(true);
    setPreview(undefined);
    setMessage(undefined);
    try {
      const selected = await pickStatement();
      if (selected) setPreview(selected);
      else setMessage({ text: 'No file chosen. Nothing was added.' });
    } catch (error) {
      setMessage({
        text: error instanceof StatementError ? error.message : 'The file couldn’t be read. It may be damaged. Download the statement again.',
        failed: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function confirm(selected: StatementPreview) {
    setBusy(true);
    setMessage(undefined);
    try {
      await tax.saveStatement(selected);
      setMessage({
        text: `Added ${count(selected.newTrades.length, 'trade')} and ${count(selected.newDividends.length - selected.corrections.length, 'dividend')}${
          selected.corrections.length ? `, and corrected ${count(selected.corrections.length, 'dividend')}` : ''
        }${selected.completed.length ? `. Filled in missing details of ${count(selected.completed.length, 'saved trade')}` : ''}, ${longDate(selected.statement.from)} to ${longDate(selected.statement.to)}.`,
      });
    } catch {
      setMessage({ text: 'Saving didn’t finish. Choose the same file again to add what is still missing.', failed: true });
    } finally {
      setPreview(undefined);
      setBusy(false);
    }
  }

  return (
    <TaxPage title="Add a statement">
      {mode === 'finding' ? <Loading /> : mode !== 'real' ? <Text>Adding a statement works with your own accounts.</Text> : (
        <>
          <Text>
            For years the connection doesn’t reach. In Interactive Brokers, make an Activity Statement for a whole year, in CSV and in English. You see what would be
            added before anything is saved.
          </Text>
          <TaxAction label={preview ? 'Choose another file' : 'Choose a file'} onPress={() => void pick()} disabled={busy} />
          {busy && <Loading />}
          {!!message && (
            <Text accessibilityLiveRegion="polite" weight="semibold" tone={message.failed ? 'loss' : 'ink'}>
              {message.text}
            </Text>
          )}
          {message && !message.failed && !preview && <TaxAction label="Back to Tax" onPress={() => router.back()} />}
          {records.isError && preview && <LoadError what="your saved statements" onRetry={() => records.refetch()} />}
          {preview && (
            <Preview preview={preview} busy={busy}
              saved={records.data?.inputs.statements.some((s) => s.from === preview.statement.from && s.to === preview.statement.to)}
              onConfirm={() => void confirm(preview)}
              onDiscard={() => { setPreview(undefined); setMessage({ text: 'Nothing was added.' }); }} />
          )}
        </>
      )}
    </TaxPage>
  );
}

function Preview({ preview, saved, busy, onConfirm, onDiscard }: {
  preview: StatementPreview;
  /** Undefined until the saved statements are read */
  saved: boolean | undefined;
  busy: boolean;
  onConfirm: () => void;
  onDiscard: () => void;
}) {
  const { statement, newTrades, corrections } = preview;
  const corrected = new Set(corrections.map((c) => c.after.id));
  const newDividends = preview.newDividends.filter((d) => !corrected.has(d.id));
  const names = new Map(statement.instruments.map((i) => [i.holding, i.name]));
  const nothing = !newTrades.length && !preview.newDividends.length && !preview.completed.length;
  const { skipped } = statement;
  return (
    <View style={{ gap: space.m }}>
      <Text variant="title" accessibilityRole="header">Nothing saved yet</Text>
      <Text>The file covers {longDate(statement.from)} to {longDate(statement.to)}.</Text>
      <Panel>
        <View style={{ gap: space.xs, paddingVertical: space.m }}>
          <Line label="Trades to add" value={String(newTrades.length)} strong />
          <Line label="Dividends to add" value={String(newDividends.length)} strong />
          {corrections.length > 0 && <Line label="Dividends to correct" value={String(corrections.length)} strong />}
          {preview.completed.length > 0 && <Line label="Saved trades to fill in" value={String(preview.completed.length)} strong />}
          <Line label="Trades already saved" value={String(preview.tradesAlreadyThere)} />
          <Line label="Dividends already saved" value={String(preview.dividendsAlreadyThere)} />
          {skipped.forex > 0 && <Line label="Currency exchanges, not counted" value={String(skipped.forex)} />}
          {skipped.otherPayments > 0 && <Line label="Payments that aren’t dividends" value={String(skipped.otherPayments)} />}
        </View>
      </Panel>
      {skipped.unreadable > 0 && (
        <Text tone="loss">
          {count(skipped.unreadable, 'row')} couldn’t be read and {skipped.unreadable === 1 ? 'is' : 'are'} left out, so this file alone won’t count as covering its dates. The file may be damaged.
        </Text>
      )}
      {!nothing && (
        <Panel>
          <View style={{ gap: space.m, paddingVertical: space.m }}>
            {newTrades.slice(0, shown).map((t) => (
              <View key={t.id} accessible>
                <Text variant="secondary" weight="semibold">{names.get(t.holding) ?? t.holding}</Text>
                <Text variant="secondary" tone="inkMuted">
                  {shortDate(t.at.slice(0, 10), true)} · {t.qty > 0 ? 'bought' : 'sold'} {Math.abs(t.qty)} at {Number(t.price.toFixed(4))} {t.currency}
                </Text>
              </View>
            ))}
            {newDividends.slice(0, shown).map((d) => (
              <View key={d.id} accessible>
                <Text variant="secondary" weight="semibold">{names.get(d.holding) ?? 'Dividend'}</Text>
                <Text variant="secondary" tone="inkMuted">
                  {shortDate(d.paidOn, true)} · dividend {d.gross} {d.currency}, {d.withheld} withheld
                </Text>
              </View>
            ))}
            {corrections.slice(0, shown).map(({ before, after }) => (
              <View key={after.id} accessible>
                <Text variant="secondary" weight="semibold">{after.name ?? 'Dividend'}</Text>
                <Text variant="secondary" tone="inkMuted">
                  {correctionLine(before, after)}
                </Text>
              </View>
            ))}
            {(newTrades.length > shown || newDividends.length > shown || corrections.length > shown) && (
              <Text variant="secondary" tone="inkMuted">Only the first {shown} of each are listed. All are added.</Text>
            )}
          </View>
        </Panel>
      )}
      {nothing && saved ? (
        <Text weight="semibold">This statement was added before. Nothing new is in it.</Text>
      ) : (
        <>
          {nothing && (
            <Text>
              It has nothing new. Adding it only notes {skipped.unreadable ? 'that some rows for these dates couldn’t be read.' : 'that these dates are covered.'}
            </Text>
          )}
          <TaxAction label={nothing ? 'Note these dates' : 'Confirm and add'} disabled={busy || saved === undefined} onPress={onConfirm} />
          <TaxAction label="Cancel" disabled={busy} onPress={onDiscard} />
        </>
      )}
    </View>
  );
}
