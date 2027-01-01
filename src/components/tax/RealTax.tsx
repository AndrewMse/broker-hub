import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { useTaxYear } from '@/api/queries';
import { standInSwitch } from '@/book/current';
import { Section } from '@/components/Section';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { useSettings } from '@/state/settings';
import { taxRules } from '@/tax/rules';
import { space } from '@/theme/tokens';
import { useRomanianYear, useTaxRecords } from './hooks';
import { availableYears, brokerName, describeGap, lei, omitted, ruleName, taxNeedsReview, xtbNote, type KnownYear } from './presentation';
import { TaxAction, TaxPage } from './ui';

export function RealTax() {
  const current = useRomanianYear();
  const [selected, setSelected] = useState<number>();
  const [choose, setChoose] = useState(false);
  const year = selected ?? current;
  const { countryRule, setCountryRule } = useSettings();
  const records = useTaxRecords(true);
  const result = useTaxYear(year);
  const shown = result.data?.kind === 'real' ? result.data : undefined;
  const fresh = shown?.year === year && shown.rule === countryRule;
  const years = availableYears(current, Object.keys(taxRules).map(Number), [
    ...records.data?.all.trades.map((trade) => trade.at) ?? [],
    ...records.data?.all.dividends.map((item) => item.paidOn) ?? [],
  ], records.data?.inputs);
  const edit = (section?: string, item?: string) => router.push({ pathname: '/tax/entries', params: { year, section, item } });
  const statement = () => router.push('/tax/statement');

  return <TaxPage title="Tax">
    {standInSwitch.on() && <Text weight="semibold">Invented accounts</Text>}
    <TaxAction label={`Tax year: ${year}`} selected={choose} onPress={() => setChoose(!choose)} />
    {choose && <View style={{ gap: space.s }}>
      {years.map((value) => <TaxAction key={value} label={String(value)} selected={value === year}
        onPress={() => { setSelected(value === current ? undefined : value); setChoose(false); }} />)}
      {records.isError && <LoadError what="earlier years" onRetry={() => records.refetch()} />}
    </View>}
    <Section title="Which country counts?" bare>
      <Text variant="secondary" tone="inkMuted">Check with an accountant which country to use for gains.</Text>
      {(['issuer', 'broker'] as const).map((rule) => <TaxAction key={rule} label={ruleName[rule]}
        selected={rule === countryRule} onPress={() => setCountryRule(rule)} />)}
    </Section>
    {result.isPending && <Loading />}
    {result.isError && <LoadError what="the estimate" onRetry={() => result.refetch()} />}
    {shown && !fresh && <Text accessibilityLiveRegion="polite">Showing {shown.year}, {ruleName[shown.rule].toLowerCase()}, while the selected estimate loads.</Text>}
    {shown && !shown.known && <Text>Tax rules for {shown.year} aren’t available yet.</Text>}
    {shown?.known && <YearFigures year={shown} edit={fresh ? edit : undefined} statement={fresh ? statement : undefined} />}
    <Section title="Tax records" bare>
      <TaxAction label="Add or edit figures" onPress={() => edit()} />
      <TaxAction label="Add an Interactive Brokers statement" onPress={statement} />
      <TaxAction label="Declaration helper" onPress={() => router.push({ pathname: '/tax/declaration', params: { year } })} />
      {year === current && <TaxAction label="See the effect of closing a loss" onPress={() => router.push('/close-loss')} />}
    </Section>
  </TaxPage>;
}

function YearFigures({ year, edit, statement }: { year: KnownYear; edit?: (section: string, item?: string) => void; statement?: () => void }) {
  const { totals, cass } = year;
  const [showAll, setShowAll] = useState(false);
  const [sourceError, setSourceError] = useState(false);
  const partial = taxNeedsReview(year);
  return <>
    <Section title={`${year.year} estimate${year.complete ? '' : ' so far'}`} bare>
      <Text variant="title">{lei(totals.taxDue)} {partial ? 'from available figures' : 'estimated tax'}</Text>
      {partial && <Text>The tax total is incomplete. See what needs checking below.</Text>}
      <Text>Gains tax {lei(totals.gainsTax)} · Dividend tax after credit {lei(totals.dividendTaxDue)} · Crypto tax {lei(totals.cryptoTax)}</Text>
      {year.rulesDiffer && <Text>Using the {ruleName[year.other.rule].toLowerCase()} changes the figures. With that choice, available figures give {lei(year.other.taxDue)} tax and {lei(year.other.cass)} CASS. Switch the country choice above to see the details.</Text>}
    </Section>
    <Section title="Health contribution (CASS)" bare>
      <Text variant="secondary" tone="inkMuted">{xtbNote}</Text>
      <Text variant="title">{cass.certainty === 'unknown' ? 'Amount unknown' :
        `${cass.certainty === 'atLeast' ? 'At least' : 'Estimated'} ${lei(cass.contribution)}`}</Text>
      <Text>Income counted so far: {lei(cass.income)}. Other income: {cass.parts.other === null ? 'unanswered' : lei(cass.parts.other)}.</Text>
      <Text>{cass.toNext === null ? 'The available figures reach the highest step.' :
        `Using the available figures, another ${lei(cass.toNext)} reaches the next step.`}</Text>
      {cass.steps.map((step) => <Text key={step.from} variant="secondary">From {lei(step.from)} of income: {lei(step.contribution)} contribution</Text>)}
      {edit && <TaxAction label="Edit other income for CASS" onPress={() => edit('other')} />}
    </Section>
    <Section title="By country" bare>
      {!year.countries.length && <Text>No country figures are available for this year.</Text>}
      {year.countries.map((country) => <View key={country.country} style={{ gap: space.xs }}>
        <Text weight="semibold">{country.country === '?' ? 'Unknown country' : country.country}</Text>
        <Text>Gains {lei(country.gains)} · Losses {lei(country.losses)} · Tax on gains {lei(country.tax)}</Text>
        <Text>Earlier losses used {lei(country.carriedUsed)} · New loss to declare {lei(country.newLoss)} · Losses left {lei(country.lossLeft)}</Text>
        <Text>Dividends {lei(country.dividends.gross)} · Withheld abroad {lei(country.dividends.withheld)} · Tax after credit {lei(country.dividends.due)}</Text>
      </View>)}
      {year.carried.map((loss) => <Text key={`${loss.country}:${loss.lossYear}`}>
        {loss.country} · {loss.lossYear} loss: {lei(loss.usedBefore)} used earlier, {lei(loss.usedNow)} used this year, {lei(loss.left)} left through {loss.lastYear}.
      </Text>)}
    </Section>
    <Section title="Crypto" bare>
      <Text>Gains {lei(year.crypto.gains)} · Losses {lei(year.crypto.losses)} · Tax-free gains {lei(year.crypto.exempt)} · Tax {lei(year.crypto.tax)}</Text>
    </Section>
    <Section title="What needs checking" bare>
      {year.gaps.filter((gap) => gap.code !== 'xtbNotIncluded' && gap.code !== 'secondarySources').map((gap, index) => <View key={index} style={{ gap: space.s }}>
        <Text>{describeGap(gap)}</Text>
        {edit && gap.code === 'unknownKind' && gap.items.map((item) => <TaxAction key={`${item.broker}:${item.holding}`}
          label={`Enter the kind of ${item.holding}`} onPress={() => edit('instrument', item.holding)} />)}
        {edit && gap.code === 'unknownCountry' && <TaxAction label="Review holding countries" onPress={() => edit('instrument')} />}
        {edit && gap.code === 'missingRate' && gap.currencies.map((currency) => <TaxAction key={currency}
          label={`Enter ${currency} exchange rate`} onPress={() => edit('rate', currency)} />)}
        {edit && gap.code === 'etoroNoDividends' && <TaxAction label="Edit eToro dividends" onPress={() => edit('dividends')} />}
        {edit && gap.code === 'carriedUnchecked' && <TaxAction label="Review declared losses" onPress={() => edit('loss')} />}
        {statement && 'broker' in gap && gap.broker === 'ibkr' && (gap.code !== 'coverage' || gap.status === 'part' || gap.status === 'none') &&
          <TaxAction label="Add an Interactive Brokers statement" onPress={statement} />}
      </View>)}
      {year.leftOut.map((row) => <Text key={`${row.what}:${row.currency}`}>{omitted[row.what]} left out: {row.amount} {row.currency}.</Text>)}
    </Section>
    <Section title="Closed trades" bare>
      {!year.results.length && <Text>No closed trades are available for this year.</Text>}
      {(showAll ? year.results : year.results.slice(0, 12)).map((trade, index) => <View key={index} style={{ gap: space.xs }}>
        <Text weight="semibold">{trade.holding} · {trade.on}</Text>
        <Text>{brokerName[trade.broker]} · {trade.country === '?' ? 'Unknown country' : trade.country} · {trade.lei === null ?
          (trade.amount === null ? 'Gain or loss unknown' : `${trade.amount} ${trade.currency}, lei amount unknown`) : lei(trade.lei)}</Text>
        {edit && (trade.country === '?' || !trade.kind) && <TaxAction label={`Edit details for ${trade.holding}`} onPress={() => edit('instrument', trade.holding)} />}
      </View>)}
      {year.results.length > 12 && <TaxAction label={showAll ? 'Show fewer trades' : `Show all ${year.results.length} trades`} onPress={() => setShowAll(!showAll)} />}
    </Section>
    <Section title="Rate sources" bare>
      {year.sources.map((url) => <TaxAction key={url} label={`Open ${new URL(url).hostname} article`}
        onPress={() => { setSourceError(false); void Linking.openURL(url).catch(() => setSourceError(true)); }} />)}
      {sourceError && <Text accessibilityRole="alert">The article couldn’t be opened.</Text>}
    </Section>
  </>;
}
