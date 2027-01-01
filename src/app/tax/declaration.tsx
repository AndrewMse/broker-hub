import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Share } from 'react-native';
import { useDataMode } from '@/api/mode';
import { useTaxYear } from '@/api/queries';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { useRomanianYear } from '@/components/tax/hooks';
import { describeGap, estimateNote, lei, omitted, ruleName, xtbNote } from '@/components/tax/presentation';
import { TaxAction, TaxPage } from '@/components/tax/ui';

export default function Declaration() {
  const { year: param } = useLocalSearchParams<{ year?: string }>();
  const current = useRomanianYear();
  const year = /^\d{4}$/.test(param ?? '') && Number(param) >= 2000 && Number(param) <= current ? Number(param) : current;
  const mode = useDataMode();
  const query = useTaxYear(year);
  const [error, setError] = useState(false);
  const t = query.data?.kind === 'real' ? query.data : undefined;
  const lines = t?.known ? t.countries.map((c) => `${c.country === '?' ? 'Unknown country' : c.country}: gains ${lei(c.gains)}, losses ${lei(c.losses)}, net ${lei(c.net)}, earlier losses used ${lei(c.carriedUsed)}, new loss to declare ${lei(c.newLoss)}, losses left ${lei(c.lossLeft)}, taxable gains ${lei(c.taxable)}, tax on gains ${lei(c.tax)}, gross dividends ${lei(c.dividends.gross)}, withheld abroad ${lei(c.dividends.withheld)}, dividend tax after credit ${lei(c.dividends.due)}.`) : [];
  const manual = t?.known ? [
    ...t.gaps.filter((gap) => !['xtbNotIncluded', 'secondarySources'].includes(gap.code) &&
      !(gap.code === 'coverage' && gap.status === 'whole')).map(describeGap),
    ...t.leftOut.map((row) => `${omitted[row.what]} left out: ${row.amount} ${row.currency}.`),
  ] : [];

  return <TaxPage title="Declaration helper">
    {mode === 'finding' ? <Loading /> : mode !== 'real' ? <Text>This helper uses your own account figures.</Text> : <>
      {query.isPending && <Loading />}
      {query.isError && <LoadError what="the declaration figures" onRetry={() => query.refetch()} />}
      {t && !t.known && <Text>Tax rules for {t.year} aren’t available yet.</Text>}
      {t?.known && <>
        <Text variant="title">{t.year} · Declare by {t.declareBy}</Text>
        <Text>Country choice: {ruleName[t.rule]}. Use the available figures below to fill in your own form. {t.complete ? '' : 'The year is still in progress.'}</Text>
        {lines.length ? lines.map((line) => <Text key={line} selectable>{line}</Text>) : <Text>No country figures are available.</Text>}
        <Text>Crypto for the year: taxable gains {lei(t.crypto.taxable)}, estimated tax {lei(t.crypto.tax)}.</Text>
        <Text variant="title">Add or check by hand</Text>
        <Text>Include any XTB and other income that belongs on your declaration. Check the health contribution (CASS). {xtbNote}</Text>
        {manual.map((line, index) => <Text key={index}>{line}</Text>)}
        {!!lines.length && <TaxAction label="Copy or share the country list" disabled={query.isPlaceholderData} onPress={() => {
          setError(false);
          void Share.share({ message: [`${t.year} · Declare by ${t.declareBy}`, ruleName[t.rule], xtbNote, estimateNote,
            ...lines, 'Add or check by hand', ...manual].join('\n\n') }).catch(() => setError(true));
        }} />}
        {error && <Text accessibilityRole="alert">The share sheet couldn’t open. You can select and copy the figures above.</Text>}
      </>}
    </>}
  </TaxPage>;
}
