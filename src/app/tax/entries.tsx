import { router, useLocalSearchParams } from 'expo-router';
import { useDataMode } from '@/api/mode';
import { useTaxYear } from '@/api/queries';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { DividendForm, InstrumentForm, LossForm, OtherIncomeForm, RateForm } from '@/components/tax/forms';
import { useRomanianYear, useTaxRecords } from '@/components/tax/hooks';
import { namesOf } from '@/components/tax/presentation';
import { TaxAction, TaxPage } from '@/components/tax/ui';

const sections = {
  other: { title: 'Other income for CASS', Form: OtherIncomeForm },
  loss: { title: 'Losses declared earlier', Form: LossForm },
  dividends: { title: 'eToro dividends', Form: DividendForm },
  rate: { title: 'Exchange rates', Form: RateForm },
  instrument: { title: 'Type and country of a holding', Form: InstrumentForm },
};
type Section = keyof typeof sections;

export default function Entries() {
  const params = useLocalSearchParams<{ year?: string; section?: string; item?: string }>();
  const current = useRomanianYear();
  const year = /^\d{4}$/.test(params.year ?? '') && Number(params.year) >= 2000 && Number(params.year) <= current ? Number(params.year) : current;
  const section = params.section && Object.hasOwn(sections, params.section) ? sections[params.section as Section] : null;
  const mode = useDataMode();
  const records = useTaxRecords();
  const figures = useTaxYear(year);

  return (
    <TaxPage title="Your figures">
      {mode === 'finding' ? <Loading /> : mode !== 'real' ? <Text>Typing in figures works with your own accounts.</Text> : (
        <>
          {records.isPending && <Loading />}
          {records.isError && <LoadError what="what you typed in" onRetry={() => records.refetch()} />}
          {records.data && !section && (
            <>
              <Text variant="title" accessibilityRole="header">For {year}</Text>
              {(Object.keys(sections) as Section[]).map((key) => (
                <TaxAction key={key} label={sections[key].title}
                  onPress={() => router.push({ pathname: '/tax/entries', params: { year, section: key } })} />
              ))}
            </>
          )}
          {records.data && section && (
            <>
              <Text variant="title" accessibilityRole="header">{section.title}, {year}</Text>
              <section.Form
                key={`${year}:${params.section}:${params.item}`}
                year={year}
                current={current}
                inputs={records.data.inputs}
                figures={figures.data?.kind === 'real' ? figures.data : undefined}
                held={records.data.all.accounts.flatMap((account) => account.holdings)}
                names={namesOf(records.data.all)}
                paid={records.data.all.dividends.filter((d) => d.broker !== 'xtb' && !d.country && d.paidOn.startsWith(`${year}-`)).map((d) => d.holding)}
                item={params.item}
              />
            </>
          )}
        </>
      )}
    </TaxPage>
  );
}
