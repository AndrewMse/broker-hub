import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Share, View } from 'react-native';
import { useDataMode } from '@/api/mode';
import { useTaxYear } from '@/api/queries';
import { Panel } from '@/components/Section';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { useRomanianYear, useTaxRecords } from '@/components/tax/hooks';
import {
  amount, byHand, countryName, cryptoLines, declarationLines, declarationText, declarationTotals, hasForeignFigures, longDate, nothingListed,
  ruleName, shownCountries, xtbNote,
} from '@/components/tax/presentation';
import { Line, TaxAction, TaxPage } from '@/components/tax/ui';
import { space } from '@/theme/tokens';

export default function Declaration() {
  const { year: param } = useLocalSearchParams<{ year?: string }>();
  const current = useRomanianYear();
  const year = /^\d{4}$/.test(param ?? '') && Number(param) >= 2000 && Number(param) <= current ? Number(param) : current;
  const mode = useDataMode();
  const query = useTaxYear(year);
  const records = useTaxRecords();
  const [error, setError] = useState(false);
  const t = query.data?.kind === 'real' && query.data.year === year ? query.data : undefined;
  const something = !records.data || hasForeignFigures(records.data.all.accounts, records.data.all.trades, records.data.inputs);

  return (
    <TaxPage title="Declaration helper">
      {mode === 'finding' ? <Loading /> : mode !== 'real' ? <Text>This helper works with your own accounts.</Text> : (
        <>
          {!query.isError && !t && <Loading />}
          {query.isError && <LoadError what="the declaration figures" onRetry={() => query.refetch()} />}
          {t && !t.known && <Text>There are no tax rules for {t.year} here.</Text>}
          {t?.known && !something && <Text>Nothing to list yet. Add an Interactive Brokers or eToro account, or a statement.</Text>}
          {t?.known && something && (
            <>
              <View style={{ gap: space.xs }}>
                <Text variant="title" accessibilityRole="header">{t.year}: declare by {longDate(t.declareBy)}</Text>
                <Text variant="secondary" tone="inkMuted">
                  {ruleName[t.rule]} counts for gains.{t.complete ? '' : ' The year isn’t over.'} This doesn’t fill in or send a form.
                </Text>
              </View>
              <View style={{ gap: space.xs }}>
                <Text variant="secondary">Tax</Text>
                <Text variant="value">{declarationTotals(t).tax.value}</Text>
                <Text variant="secondary">{declarationTotals(t).tax.note}</Text>
                <Text variant="secondary">CASS: {declarationTotals(t).cass}. {xtbNote}</Text>
              </View>
              <TaxAction label="Copy or share the list" onPress={() => {
                setError(false);
                void Share.share({ message: declarationText(t) }).catch(() => setError(true));
              }} />
              {error && <Text accessibilityRole="alert">Sharing couldn’t open. Press and hold a figure to copy it.</Text>}
              {!shownCountries(t).length && <Text>{nothingListed(t)}</Text>}
              {shownCountries(t).map((c) => (
                <Panel key={c.country}>
                  <View style={{ gap: space.xs, paddingVertical: space.m }}>
                    <Text weight="semibold" accessibilityRole="header">{countryName(c.country)}</Text>
                    {declarationLines(t, c).map(([label, value]) => (
                      <Line key={label} label={label} value={amount(value)} />
                    ))}
                  </View>
                </Panel>
              ))}
              <Panel>
                <View style={{ gap: space.xs, paddingVertical: space.m }}>
                  <Text weight="semibold" accessibilityRole="header">Crypto</Text>
                  {cryptoLines(t).map(([label, value]) => (
                    <Line key={label} label={label} value={amount(value)} />
                  ))}
                </View>
              </Panel>
              <View style={{ gap: space.s }}>
                <Text variant="title" accessibilityRole="header">Still to do by hand</Text>
                {byHand(t).map((line) => (
                  <Text key={line} variant="secondary">• {line}</Text>
                ))}
              </View>
            </>
          )}
        </>
      )}
    </TaxPage>
  );
}
