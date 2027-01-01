import { useState } from 'react';
import { useDataMode } from '@/api/mode';
import { Text } from '@/components/Text';
import { TaxAction, TaxPage } from '@/components/tax/ui';
import { pickStatement, tax } from '@/tax/app';
import { StatementError, type StatementPreview } from '@/tax/statement';
import { useTaxRecords } from '@/components/tax/hooks';
import { LoadError, Loading } from '@/components/States';

export default function StatementScreen() {
  const mode = useDataMode();
  const records = useTaxRecords(mode === 'real');
  const [preview, setPreview] = useState<StatementPreview>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const hasRows = !!(preview?.newTrades.length || preview?.newDividends.length);
  const savedSpan = records.data?.inputs.statements.some((span) =>
    span.from === preview?.statement.from && span.to === preview?.statement.to);
  const repeated = savedSpan && !hasRows;

  async function pick() {
    setBusy(true);
    setPreview(undefined);
    setMessage('');
    try {
      const selected = await pickStatement();
      if (selected) setPreview(selected);
      else setMessage('File selection cancelled. Nothing was added.');
    } catch (error) {
      setMessage(error instanceof StatementError ? error.message : 'The file couldn’t be read. Choose an intact Interactive Brokers Activity Statement CSV.');
    } finally {
      setBusy(false);
    }
  }

  async function confirm(selected: StatementPreview) {
    setBusy(true);
    setMessage('');
    try {
      await tax.saveStatement(selected);
      setPreview(undefined);
      setMessage('Statement saved. Open the year in Tax to see the updated figures.');
    } catch {
      setMessage('The statement couldn’t be fully saved. Choose the same file again to check what still needs adding.');
      setPreview(undefined);
    } finally {
      setBusy(false);
    }
  }

  return <TaxPage title="Add a statement">
    {mode === 'finding' ? <Loading /> : mode !== 'real' ? <Text>Statement import is available with your own accounts.</Text> : <>
      <Text>Choose a yearly Interactive Brokers Activity Statement in CSV format. You’ll see what can be added before you confirm.</Text>
      <TaxAction label="Choose a file" onPress={() => void pick()} disabled={busy} />
      {preview && <>
        <Text variant="title">Statement preview</Text>
        <Text>{preview.statement.from} to {preview.statement.to}</Text>
        <Text>{preview.newTrades.length} new trades · {preview.newDividends.length} new dividends</Text>
        <Text>{preview.tradesAlreadyThere} trades and {preview.dividendsAlreadyThere} dividends are already saved.</Text>
        {records.isError && <LoadError what="saved statement history" onRetry={() => records.refetch()} />}
        {repeated ? <Text>This statement is already saved. Nothing needs adding.</Text> :
          <TaxAction label="Confirm and add statement" disabled={busy || !records.data} onPress={() => void confirm(preview)} />}
        <TaxAction label="Discard preview" disabled={busy} onPress={() => { setPreview(undefined); setMessage('Preview discarded. Nothing was added.'); }} />
      </>}
      {busy && <Loading />}
      {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
    </>}
  </TaxPage>;
}
