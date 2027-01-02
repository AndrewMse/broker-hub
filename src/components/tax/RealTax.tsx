import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { useTaxYear } from '@/api/queries';
import { standInSwitch } from '@/book/current';
import { Panel, Section } from '@/components/Section';
import { LoadError, Loading } from '@/components/States';
import { Text } from '@/components/Text';
import { shortDate } from '@/lib/format';
import { useSettings } from '@/state/settings';
import { dayIn } from '@/tax/dates';
import { rulesFor, taxRules } from '@/tax/rules';
import { color, space } from '@/theme/tokens';
import { useRomanianYear, useTaxRecords } from './hooks';
import { Answered, DividendPairs, TradePairs } from './Pairs';
import {
  availableYears, brokerName, cassHeadline, countryLines, countryName, describeGap, hasForeignFigures, holdingName, kindName, namesOf,
  lei, leftOutLines, longDate, rateNote, ruleName, shownCountries, splitGaps, taxHeadline, xtbNote, type KnownYear,
} from './presentation';
import { Choices, Line, TaxAction, TaxPage } from './ui';

type Edit = (section?: string, item?: string) => void;

export function RealTax() {
  const current = useRomanianYear();
  // Nothing chosen follows the current year, over New Year too
  const [chosen, setChosen] = useState<number>();
  const [choosing, setChoosing] = useState(false);
  const year = chosen ?? current;
  const { countryRule, setCountryRule } = useSettings();
  const records = useTaxRecords();
  const result = useTaxYear(year);
  const shown = result.data?.kind === 'real' ? result.data : undefined;
  const fresh = shown?.year === year && shown.rule === countryRule;
  const all = records.data?.all;
  const years = availableYears(current, Object.keys(taxRules).map(Number), [
    ...(all?.trades.map((trade) => trade.at) ?? []),
    ...(all?.dividends.map((item) => item.paidOn) ?? []),
  ], records.data?.inputs);
  const something = !records.data || hasForeignFigures(records.data.all.accounts, records.data.all.trades, records.data.inputs);
  const edit: Edit = (section, item) =>
    router.push({ pathname: '/tax/entries', params: { year, ...(section && { section }), ...(item && { item }) } });
  const choose = (value: number) => {
    setChosen(value === current ? undefined : value);
    setChoosing(false);
  };
  const last = rulesFor(current - 1);
  const lastDue =
    year === current && last && years.includes(current - 1) && dayIn(new Date(), 'Europe/Bucharest') <= last.declareBy ? last.declareBy : null;

  return (
    <TaxPage title="Tax">
      {standInSwitch.on() && <Text weight="semibold">Invented accounts</Text>}
      <View style={{ gap: space.s }}>
        <TaxAction label={`Tax year ${year}${choosing ? '' : ' · Change'}`} onPress={() => setChoosing(!choosing)} />
        {choosing && (
          <Choices>
            {years.map((value) => (
              <TaxAction key={value} label={String(value)} selected={value === year} onPress={() => choose(value)} />
            ))}
          </Choices>
        )}
        {choosing && records.isError && <LoadError what="earlier years" onRetry={() => records.refetch()} />}
        {lastDue && (
          <TaxAction label={`${current - 1}: declare by ${longDate(lastDue)}`} onPress={() => choose(current - 1)} />
        )}
      </View>

      {result.isPending && <Loading />}
      {result.isError && <LoadError what="the estimate" onRetry={() => result.refetch()} />}
      {shown && !fresh && !result.isError && (
        <Text accessibilityLiveRegion="polite" tone="inkMuted">
          Working it out again. Still showing {shown.year}, {ruleName[shown.rule].toLowerCase()}.
        </Text>
      )}
      {shown && !shown.known && (
        <Text>There are no tax rules for {shown.year} here, so there’s no estimate.</Text>
      )}
      {shown?.known && !something && (
        <Text>Nothing to estimate yet. Add an Interactive Brokers or eToro account, or a statement.</Text>
      )}
      {shown?.known && something && (
        <Figures key={shown.year} year={shown} held={all ? namesOf(all) : []} edit={fresh ? edit : undefined} />
      )}

      <Section title="Which country counts for gains?" bare>
        <Text variant="secondary" tone="inkMuted">
          It isn’t settled. Ask your accountant. Dividends always count where they come from.
        </Text>
        <Choices>
          {(['issuer', 'broker'] as const).map((rule) => (
            <TaxAction key={rule} label={ruleName[rule]} selected={rule === countryRule} onPress={() => setCountryRule(rule)} />
          ))}
        </Choices>
      </Section>

      <Section title="Add to the figures" bare>
        <TaxAction label="Type in or change figures" onPress={() => edit()} />
        <TaxAction label="Add an Interactive Brokers statement" onPress={() => router.push('/tax/statement')} />
        <TaxAction label="Declaration helper" onPress={() => router.push({ pathname: '/tax/declaration', params: { year } })} />
        {year === current && <TaxAction label="What if you close a loss?" onPress={() => router.push('/close-loss')} />}
      </Section>
    </TaxPage>
  );
}

function Figures({ year, held, edit }: { year: KnownYear; held: { id: string; name: string }[]; edit?: Edit }) {
  const { totals, cass, crypto } = year;
  const tax = taxHeadline(year);
  const health = cassHeadline(year);
  const { toCheck, covered } = splitGaps(year);
  const countries = shownCountries(year);
  const [all, setAll] = useState(false);
  const [sourceError, setSourceError] = useState(false);
  const leftOut = leftOutLines(year);
  const top = cass.steps.at(-1)!.from;

  return (
    <>
      <Section title={`${year.year} tax${year.complete ? '' : ' so far'}`}>
        <View style={{ gap: space.s, paddingVertical: space.m }}>
          <View accessible style={{ gap: space.xs }}>
            <Text variant="value">{tax.value}</Text>
            <Text variant="secondary" tone="inkMuted">
              {tax.note}
            </Text>
          </View>
          <Line label="On gains" value={lei(totals.gainsTax)} />
          <Line label="On dividends, after tax withheld abroad" value={lei(totals.dividendTaxDue)} />
          <Line label="On crypto" value={lei(totals.cryptoTax)} />
          {year.rulesDiffer && (
            <Text variant="secondary">
              The country choice matters here. With {ruleName[year.other.rule].toLowerCase()} instead, what’s known gives{' '}
              {lei(year.other.taxDue)} tax and {lei(year.other.cass)} CASS.
            </Text>
          )}
          <Text variant="secondary" tone="inkMuted">
            Declare by {longDate(year.declareBy)}.
          </Text>
        </View>
      </Section>

      {(toCheck.length > 0 || leftOut.length > 0) && (
        <Section title="What’s missing or to check">
          {leftOut.map((line) => (
            <Text key={line} variant="secondary" style={{ paddingVertical: space.m }}>
              {line}
            </Text>
          ))}
          {toCheck.map((gap, index) => (
            <View key={index} style={{ gap: space.s, paddingVertical: space.m }}>
              <Text variant="secondary">{describeGap(gap)}</Text>
              {gap.code === 'tradesToCheck' && <TradePairs items={gap.items} held={held} ready={!!edit} />}
              {gap.code === 'dividendsToCheck' && <DividendPairs items={gap.items} held={held} ready={!!edit} />}
              {edit && gap.code === 'carriedUnknown' && gap.uncovered && !gap.etoroOnly && (
                <TaxAction label="Add a statement" onPress={() => router.push('/tax/statement')} />
              )}
              {edit && gap.code === 'unknownKind' &&
                gap.items.map((item) => (
                  <TaxAction key={item.holding} label={`Say what ${holdingName(item.holding, held)} is`} onPress={() => edit('instrument', item.holding)} />
                ))}
              {edit && gap.code === 'unknownCountry' && year.results.some((r) => r.country === '?') && (
                <TaxAction label="Enter the country" onPress={() => edit('instrument')} />
              )}
              {edit && gap.code === 'missingRate' &&
                gap.currencies.map((currency) => (
                  <TaxAction key={currency} label={`Enter the ${currency} rate`} onPress={() => edit('rate', currency)} />
                ))}
              {edit && gap.code === 'etoroNoDividends' && <TaxAction label="Enter eToro dividends" onPress={() => edit('dividends')} />}
              {edit && gap.code === 'otherIncomeNotTyped' && <TaxAction label="Answer other income" onPress={() => edit('other')} />}
              {edit && (gap.code === 'carriedUnchecked' || gap.code === 'carriedUnknown') && <TaxAction label="Check your declared losses" onPress={() => edit('loss')} />}
              {edit && ((gap.code === 'coverage' && gap.broker === 'ibkr') || gap.code === 'assignedAlone' || gap.code === 'dividendsUnclear') && (
                <TaxAction label="Add a statement" onPress={() => router.push('/tax/statement')} />
              )}
            </View>
          ))}
        </Section>
      )}

      <Section title="Health contribution (CASS)">
        <View style={{ gap: space.s, paddingVertical: space.m }}>
          <Text variant="secondary" weight="semibold">
            {xtbNote}
          </Text>
          <Text variant="value">{health.value}</Text>
          <View
            accessibilityElementsHidden
            style={{ height: 8, borderRadius: 4, backgroundColor: color.sunken, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(1, cass.income / top) * 100}%`, height: 8, backgroundColor: color.accent }} />
          </View>
          <Text variant="secondary">{health.income}</Text>
          <Text variant="secondary">{health.next}</Text>
          {cass.steps.map((step, index) => (
            <Line key={step.from} label={`From ${lei(step.from)} of income`} value={lei(step.contribution)} strong={index === cass.reached} />
          ))}
          <Line label="Of the income: gains" value={lei(cass.parts.gains)} />
          <Line label="Dividends after tax withheld" value={lei(cass.parts.dividends)} />
          <Line label="Crypto" value={lei(cass.parts.crypto)} />
          <Line label="Other income" value={cass.parts.other === null ? 'Not answered' : cass.parts.other === 0 ? 'None' : lei(cass.parts.other)} />
          {edit && <TaxAction label="Change other income" onPress={() => edit('other')} />}
        </View>
      </Section>

      <Section title="By country" bare>
        {!countries.length && (
          <Text variant="secondary" tone="inkMuted">
            No gains, losses or dividends are known for {year.year}.
          </Text>
        )}
        {countries.map((c) => (
          <Panel key={c.country}>
            <View style={{ gap: space.xs, paddingVertical: space.m }}>
              <Text variant="body" weight="semibold" accessibilityRole="header">
                {countryName(c.country)}
              </Text>
              {countryLines(c)
                .filter(([, value]) => value !== 0)
                .map(([label, value]) => (
                  <Line key={label} label={label} value={lei(value)} />
                ))}
              {countryLines(c).every(([, value]) => value === 0) && <Text variant="secondary">Nothing here could be counted. See what’s missing.</Text>}
              {(c.gainsPartial || c.dividendsPartial) && (
                <Text variant="secondary">
                  {c.gainsPartial && c.dividendsPartial ? 'These are' : c.gainsPartial ? 'The gains and losses are' : 'The dividends are'} only what’s known.
                </Text>
              )}
              {c.unknown > 0 && <Text variant="secondary">{c.unknown === 1 ? '1 sale' : `${c.unknown} sales`} with an unknown result left out.</Text>}
            </View>
          </Panel>
        ))}
        {year.carried.map((loss) => (
          <Text key={`${loss.country}:${loss.lossYear}`} variant="secondary">
            {countryName(loss.country)}, loss from {loss.lossYear}:{' '}
            {loss.unknown
              ? `how much is left isn’t known. Usable through ${loss.lastYear}.`
              : `${lei(loss.usedBefore)} used before ${year.year}, ${lei(loss.usedNow)} used in ${year.year}, ${loss.leftUnsure ? 'at least ' : ''}${lei(loss.left)} left, usable through ${loss.lastYear}.${loss.leftUnsure ? ' More could be left, because the older loss goes first.' : ''}`}
          </Text>
        ))}
        {crypto.sales > 0 && (
          <Panel>
            <View style={{ gap: space.xs, paddingVertical: space.m }}>
              <Text variant="body" weight="semibold" accessibilityRole="header">
                Crypto
              </Text>
              <Line label="Gains" value={lei(crypto.gains)} />
              <Line label="Losses, which can’t be used" value={lei(crypto.losses)} />
              <Line label="Tax-free small gains" value={lei(crypto.exempt)} />
              <Line label="Tax" value={lei(crypto.tax)} />
            </View>
          </Panel>
        )}
      </Section>

      <Section title="Closed trades">
        {!year.results.length && (
          <Text variant="secondary" tone="inkMuted" style={{ paddingVertical: space.m }}>
            No closed trades are known for {year.year}.
          </Text>
        )}
        {year.results.slice(0, all ? undefined : 8).map((trade, index) => (
          <View key={index} style={{ gap: space.xs, paddingVertical: space.m, borderTopWidth: index ? 1 : 0, borderTopColor: color.line }}>
            <View accessible style={{ gap: space.xs }}>
              <Text variant="secondary" weight="semibold">
                {holdingName(trade.holding, held)}
              </Text>
              <Line
                label={`${shortDate(trade.on, true)} · ${brokerName[trade.broker]}`}
                value={trade.lei !== null ? lei(trade.lei) : trade.amount === null ? 'Result unknown' : `${trade.amount.toFixed(2)} ${trade.currency}, no rate`}
              />
              <Text variant="small" weight="regular" tone="inkMuted">
                {trade.kind ? kindName[trade.kind] : 'Type unknown'}{trade.kind === 'crypto' ? '' : ` · ${countryName(trade.country)}`}
              </Text>
            </View>
            {edit && (!trade.kind || (trade.country === '?' && trade.kind !== 'crypto')) && (
              <TaxAction label="Fill in what’s unknown" accessibilityLabel={`Fill in what’s unknown for ${holdingName(trade.holding, held)}`} onPress={() => edit('instrument', trade.holding)} />
            )}
          </View>
        ))}
        {year.results.length > 8 && (
          <View style={{ paddingVertical: space.m }}>
            <TaxAction label={all ? 'Show fewer' : `Show all ${year.results.length}`} onPress={() => setAll(!all)} />
          </View>
        )}
      </Section>

      <Section title="What the figures use" bare>
        <Answered items={year.answered} held={held} ready={!!edit} />
        {covered.map((gap, index) => (
          <Text key={index} variant="secondary" tone="inkMuted">
            {describeGap(gap)}
          </Text>
        ))}
        {year.leiRates.map((rate) => (
          <Text key={rate.currency} variant="secondary" tone="inkMuted">
            1 {rate.currency} = {rate.rate === null ? 'unknown' : `${rate.rate.toLocaleString('en-GB', { maximumFractionDigits: 4 })} lei`}
            {rate.typed ? ', as you typed' : rate.rate === null ? '' : ', the average for the year'}
          </Text>
        ))}
        {year.leiRates.length > 0 && (
          <Text variant="secondary" tone="inkMuted">
            {rateNote}
          </Text>
        )}
        <Choices>
          {year.sources.map((url) => (
            <TaxAction
              key={url}
              label={`Rules: ${new URL(url).hostname}`}
              onPress={() => {
                setSourceError(false);
                void Linking.openURL(url).catch(() => setSourceError(true));
              }}
            />
          ))}
        </Choices>
        {sourceError && <Text accessibilityRole="alert">The page couldn’t be opened.</Text>}
      </Section>
    </>
  );
}
