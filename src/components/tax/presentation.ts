import type { BrokerId, DividendPair, RealTaxYear, TaxGap, TaxInputs, TaxKind, TradePair } from '../../api/types.ts';
import type { BookData, BookDividend } from '../../book/types.ts';
import type { Outcome } from '../../tax/close-loss.ts';
import { dayIn } from '../../tax/dates.ts';

/** The words and choices of the tax screens. No figures are worked out here. */

export type KnownYear = Extract<RealTaxYear, { known: true }>;
export const romanianYear = (now: Date) => Number(dayIn(now, 'Europe/Bucharest').slice(0, 4));
export const lei = (value: number) =>
  `${value.toLocaleString('en-GB', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })} lei`;
export const brokerName: Record<BrokerId, string> = { ibkr: 'Interactive Brokers', etoro: 'eToro', xtb: 'XTB' };
export const ruleName = { issuer: 'Company’s country', broker: 'Broker’s country' };
export const kindName: Record<TaxKind, string> = { share: 'Share', fund: 'Fund', option: 'Option', cfd: 'CFD', crypto: 'Crypto' };
export const omitted = { gain: 'Gains', loss: 'Losses', dividends: 'Dividends', withheld: 'Tax withheld' };
export const xtbNote = 'XTB isn’t included.';
export const estimateNote = 'An estimate, not advice. Rates come from secondary sources. Check with an accountant.';

const countries: Record<string, string> = {
  AT: 'Austria', AU: 'Australia', BE: 'Belgium', BM: 'Bermuda', BR: 'Brazil', CA: 'Canada', CH: 'Switzerland', CN: 'China',
  CY: 'Cyprus', DE: 'Germany', DK: 'Denmark', ES: 'Spain', FI: 'Finland', FR: 'France', GB: 'United Kingdom',
  GG: 'Guernsey', HK: 'Hong Kong', IE: 'Ireland', IL: 'Israel', IN: 'India', IT: 'Italy', JE: 'Jersey', JP: 'Japan',
  KY: 'Cayman Islands', LU: 'Luxembourg', NL: 'Netherlands', NO: 'Norway', PL: 'Poland', PT: 'Portugal', RO: 'Romania',
  SE: 'Sweden', TW: 'Taiwan', US: 'United States',
};
/** "?" is a country that isn't known. A code with no name here is shown as it is. */
export const countryName = (code: string) => (code === '?' ? 'Unknown country' : (countries[code] ?? code));

/** "2026-05-25" as "25 May 2026". */
export const longDate = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** This year, and every earlier one that has rules, trades, dividends or something typed in. */
export function availableYears(current: number, ruleYears: number[], dates: string[], inputs?: TaxInputs) {
  const found = [
    current,
    ...ruleYears,
    ...dates.map((date) => Number(date.slice(0, 4))),
    ...(inputs?.statements.flatMap((row) => [Number(row.from.slice(0, 4)), Number(row.to.slice(0, 4))]) ?? []),
    ...[...(inputs?.losses ?? []), ...(inputs?.dividends ?? []), ...(inputs?.otherIncome ?? []), ...(inputs?.rates ?? [])].map((row) => row.year),
  ];
  return [...new Set(found)].filter((year) => Number.isInteger(year) && year >= 2000 && year <= current).sort((a, b) => b - a);
}

/** Names of what is held, then of what was traded or paid a dividend. */
export const namesOf = (all: Pick<BookData, 'accounts' | 'trades' | 'dividends'>) => [
  ...all.accounts.flatMap((a) => a.holdings),
  ...[...all.trades, ...all.dividends].flatMap((x) => (x.name ? [{ id: x.holding, name: x.name }] : [])),
];

/** The broker's name for a holding when one is known, otherwise its number at the broker. */
export function holdingName(id: string, held: { id: string; name: string }[]) {
  const found = held.find((h) => h.id === id)?.name;
  if (found) return found;
  const [broker, number, ...rest] = id.split(':');
  if ((broker !== 'ibkr' && broker !== 'etoro') || !number) return id;
  const extra = [rest.includes('cfd') && 'CFD', rest.includes('short') && 'sold short'].filter(Boolean).join(', ');
  return `${brokerName[broker]} item ${number.replace(/^csv-/, '')}${extra ? ` (${extra})` : ''}`;
}

const sales = (count: number) => (count === 1 ? '1 sale' : `${count} sales`);

const figure = (value: number) => value.toLocaleString('en-GB', { maximumFractionDigits: 5 });

/** One side of a flagged pair, as its source lists it. */
export function entryLine(row: TradePair['rows'][number], currency: string) {
  const time = row.at.slice(11, 16);
  const result = row.realized === null ? ', result unknown' : row.realized ? `, result ${figure(row.realized)} ${currency}` : '';
  const when = `${longDate(row.at.slice(0, 10))}${time ? ` at ${time}` : ''}`;
  return `${row.from === 'statement' ? 'Statement' : 'Connection'}: ${row.qty > 0 ? 'bought' : 'sold'} ${figure(Math.abs(row.qty))} at ${figure(row.price)} ${currency}, ${when}${result}.`;
}

export const dividendLine = (pair: DividendPair) =>
  `${figure(pair.gross)} ${pair.currency} on ${longDate(pair.on)}, listed as ${pair.names[0] || 'no name'} in your statement and ${pair.names[1] || 'no name'} in your connection.`;

/** What a file changes about a saved dividend */
export function correctionLine(before: BookDividend, after: BookDividend) {
  const on = longDate(after.paidOn);
  if (after.gross === before.gross && after.withheld === before.withheld) return `${on}: the file doesn’t agree with what’s saved. It will be shown to check.`;
  const paid = after.gross === before.gross ? '' : `dividend ${figure(before.gross)} becomes ${figure(after.gross)} ${after.currency}`;
  const tax = after.withheld === before.withheld ? '' : `tax withheld ${figure(before.withheld)} becomes ${figure(after.withheld)} ${after.currency}`;
  return `${on}: ${[paid, tax].filter(Boolean).join(', ')}.${after.unsure ? ' It may be counted already, so it will be shown to check.' : ''}`;
}

export function describeGap(gap: TaxGap): string {
  switch (gap.code) {
    case 'xtbNotIncluded':
      return xtbNote;
    case 'secondarySources':
      return estimateNote;
    case 'etoroNoDividends':
      return gap.typed
        ? 'eToro dividends are the amounts you entered. Check they cover the whole year.'
        : 'eToro doesn’t give dividends. Enter them, or say there were none.';
    case 'unknownResult':
      return `${brokerName[gap.broker]}: the gain or loss is missing for ${sales(gap.count)}.`;
    case 'unknownFee':
      return `${brokerName[gap.broker]}: the fee is missing for ${sales(gap.count)}.`;
    case 'coverage': {
      const broker = brokerName[gap.broker];
      const lost = gap.unreadable
        ? ` ${gap.unreadable === 1 ? '1 row' : `${gap.unreadable} rows`} of an added statement couldn’t be read. Download it again.`
        : '';
      if (gap.status === 'none') return `${broker}: no sales history for this year.`;
      if (gap.from === null) return `${broker}: it isn’t known which dates the sales history covers. Update the account${gap.broker === 'etoro' ? '' : ', or add a statement'}.${lost}`;
      if (gap.late) {
        const year = Number(gap.late.to.slice(0, 4));
        const days = gap.late.from === gap.late.to ? longDate(gap.late.to) : `${longDate(gap.late.from)} to ${longDate(gap.late.to)}`;
        return `${broker}: shares sold in the last days of ${year} count in ${year + 1}, and the history doesn’t cover ${days}. ${gap.broker === 'etoro' ? 'eToro has no file to add for them, so check those days there yourself.' : `Add the statement for ${year}.`}${lost}`;
      }
      const span = `${longDate(gap.from!)} to ${longDate(gap.to!)}${gap.statement ? ', with a statement' : ''}`;
      const what = gap.status === 'whole' ? 'the whole year' : gap.status === 'soFar' ? 'the year so far' : 'only part of the year';
      return `${broker}: history covers ${what}, ${span}.${lost}`;
    }
    case 'brokerFigures': {
      const { count, assigned = 0, order = 0, differs = 0, short = 0 } = gap;
      const rest = count - assigned - order - differs - short;
      const because = (n: number) => `${sales(n)} ${n === 1 ? 'uses' : 'use'} the broker’s own gain or loss, because`;
      return [
        ...(rest > 0 ? [`${because(rest)} the full purchase history is missing.`] : []),
        ...(assigned ? [`${because(assigned)} the shares came from an option that can’t be matched to them.`] : []),
        ...(order ? [`${because(order)} it isn’t known whether you bought or sold first that day.`] : []),
        ...(differs ? [`${because(differs)} it doesn’t follow from your trades alone. A share split can do that.`] : []),
        ...(count > short ? ['The tax office counts the average price paid.'] : []),
        ...(short ? [`${short === 1 ? '1 buyback uses' : `${short} buybacks use`} the broker’s own gain or loss, because you sold first and bought back later, at several selling prices. It isn’t settled whether tax counts the average of those prices or the oldest sale first.`] : []),
      ].join(' ');
    }
    case 'cfdFigures':
      return `${gap.count === 1 ? '1 closed CFD uses' : `${gap.count} closed CFDs use`} your broker’s own result. A CFD is settled between you and the broker, so the average price isn’t used.`;
    case 'cancelUnclear':
      return `Your broker cancelled ${gap.items.length === 1 ? 'a trade' : `${gap.items.length} trades`}, but it isn’t clear which: ${gap.items
        .map((c) => `${figure(Math.abs(c.qty))} at ${figure(c.price)} ${c.currency}, cancelled ${longDate(c.on)}`)
        .join('; ')}. Compare this year’s result with your broker’s.`;
    case 'assignedAlone':
      return `${gap.count === 1 ? 'An option' : `${gap.count} options`} ended in buying or selling shares, but those shares aren’t in the history. The money from ${gap.count === 1 ? 'it' : 'them'} isn’t counted. Add a statement for that year.`;
    case 'assignedPremium':
      return 'When an option ends in buying or selling shares, its money counts with the shares, in the year they’re sold. It isn’t settled whether it counts in the year you got it instead.';
    case 'dividendsUnclear':
      return `${gap.items.length === 1 ? 'A dividend has' : `${gap.items.length} dividends have`} a tax correction that doesn’t fit what’s saved: ${gap.items
        .map((d) => `${longDate(d.on)}, ${figure(d.gross)} ${d.currency} with ${figure(d.withheld)} ${d.currency} tax withheld`)
        .join('; ')}. Add the statement for the year it was paid in, and compare it with your broker’s.`;
    case 'unknownCountry':
      return `The country is unknown for ${gap.count === 1 ? '1 sale or dividend' : `${gap.count} sales or dividends`}.`;
    case 'unknownKind':
      return `${gap.items.length === 1 ? '1 thing you sold has' : `${gap.items.length} things you sold have`} no known type, so ${gap.items.length === 1 ? 'it counts' : 'they count'} as shares. That is wrong for crypto.`;
    case 'missingRate':
      return `There’s no average exchange rate for ${gap.currencies.join(', ')}. You may be offline. Try later, or enter one.`;
    case 'otherIncomeNotTyped':
      return 'Other income, such as rent, isn’t answered. It counts toward CASS. Enter it, or say there was none.';
    case 'treatyUnknown':
      return `The app doesn’t know how much foreign dividend tax counts for ${gap.countries.map(countryName).join(', ')}.`;
    case 'usOverWithheld':
      return 'The US kept more than 10% of a dividend. Only 10% counts. Your broker can correct this.';
    case 'carriedUnchecked':
      return `The app couldn’t check whether earlier losses were already used in ${gap.years.join(', ')}. The tax is worked out without them, so it could be lower. Enter what was left of them after ${Math.max(...gap.years)}.`;
    case 'tradesToCheck':
      return `${gap.items.length === 1 ? 'Two entries may be the same trade' : `${gap.items.length} sets of entries may each be one trade`} listed twice. Say which below. Until you do, the figures could be wrong.`;
    case 'dividendsToCheck':
      return `${gap.items.length === 1 ? 'Two entries may be the same dividend' : `${gap.items.length} pairs of entries may each be one dividend`}. ${gap.items.length === 1 ? 'It is' : 'Each is'} counted once until you say.`;
    case 'carriedUnknown': {
      const last = Math.max(...gap.years);
      const missing = gap.uncovered
        ? `the app doesn’t have the whole sales history of ${gap.uncovered.join(', ')}`
        : gap.assignedAlone
          ? `an option in ${gap.years.join(', ')} ended in buying or selling shares that aren’t in the history`
        : gap.brokerFigures
          ? `a gain or loss in ${gap.years.join(', ')} is the broker’s own figure, and tax can count another`
          : `a sale in ${gap.years.join(', ')} has no result, country or exchange rate, or may be listed twice`;
      const settle = gap.etoroOnly
        ? `Enter what was left of the loss after ${last}.`
        : gap.uncovered
        ? `Add the statement for ${gap.uncovered.length === 1 ? 'that year' : 'those years'}, or enter what was left of the loss after ${last}.`
        : `Settle or fill in what’s missing, or enter what was left of the loss after ${last}.`;
      return `What’s left of your earlier losses in ${gap.countries.map(countryName).join(', ')} isn’t known, because ${missing}. The tax is worked out without them, so it could be lower. ${settle}`;
    }
    case 'lateFundSale':
      return `It isn’t settled which year a fund sold in the last days of December counts in. ${sales(gap.count)} of ${gap.count === 1 ? 'this kind is' : 'these are'} counted in this year.`;
    case 'carriedAndCass':
      return `It isn’t settled whether earlier losses also lower CASS. If they do, it would be ${lei(gap.contribution)}.`;
  }
}

/** Gaps to act on or be careful about, apart from what only says what the figures cover. */
export function splitGaps(year: KnownYear) {
  const toCheck: TaxGap[] = [];
  const covered: TaxGap[] = [];
  for (const gap of year.gaps) {
    // Said at the top of every tax screen
    if (gap.code === 'xtbNotIncluded' || gap.code === 'secondarySources') continue;
    // A currency with no average matters only when an amount was left out for it
    const fine =
      (gap.code === 'coverage' && (gap.status === 'whole' || gap.status === 'soFar') && !gap.unreadable) ||
      gap.code === 'assignedPremium' ||
      gap.code === 'cfdFigures' ||
      (gap.code === 'etoroNoDividends' && gap.typed) ||
      (gap.code === 'missingRate' && !year.leftOut.length);
    (fine ? covered : toCheck).push(gap);
  }
  return { toCheck, covered };
}

/**
 * How far the tax total can be trusted. "unknown" and "check": it can move either way. "atLeast": only
 * something that adds is missing. Other income touches CASS alone, which has its own certainty.
 */
export function taxStatus(year: KnownYear): 'estimate' | 'atLeast' | 'check' | 'unknown' {
  if (year.cass.certainty === 'unknown' && !year.cass.gainsOnly) return 'unknown';
  const codes = new Set(splitGaps(year).toCheck.map((gap) => gap.code));
  const either = ['unknownResult', 'unknownFee', 'brokerFigures', 'unknownCountry', 'unknownKind', 'carriedUnchecked', 'carriedUnknown', 'treatyUnknown', 'tradesToCheck', 'dividendsToCheck', 'coverage', 'assignedAlone', 'dividendsUnclear', 'cancelUnclear'] as const;
  if (either.some((code) => codes.has(code))) return 'check';
  return codes.has('etoroNoDividends') || year.leftOut.length ? 'atLeast' : 'estimate';
}

export function taxHeadline(year: KnownYear) {
  const status = taxStatus(year);
  const amount = lei(year.totals.taxDue);
  if (status === 'estimate') return { value: amount, note: `Estimated tax${year.complete ? '' : ' so far'}` };
  if (status === 'atLeast') return { value: `At least ${amount}`, note: 'Some income is missing, so the tax can only be higher.' };
  return { value: 'Not final', note: `${amount} from what’s known. It could be more or less.` };
}

export function cassHeadline(year: KnownYear) {
  const { certainty, contribution, income, toNext, steps, reached, unsure } = year.cass;
  const value = certainty === 'unknown' ? 'Not known yet' : certainty === 'atLeast' ? `At least ${lei(contribution)}` : lei(contribution);
  const known = certainty === 'estimate' ? '' : ' from what’s known';
  // The step can be certain while the gain, and so the distance to the next one, isn't
  const sofar = unsure ? ' from what’s known' : known;
  const next = toNext === null ? `The highest step is reached${known}.` : `${lei(toNext)} more income${sofar} reaches the next step, ${lei(steps[reached + 1].contribution)}.`;
  return { value, income: `Income counted${sofar}: ${lei(income)}.`, next };
}

/** Close a loss's tax. One that can move either way isn't "at least": the screen says so beside it. */
export const closeTax = ({ certainty, unsure, taxDue }: Outcome) =>
  certainty === 'unknown' ? 'Unknown' : `${certainty === 'atLeast' && !unsure ? 'At least ' : ''}${lei(taxDue)}`;

/** False when only XTB is there: a total of 0 would then say nothing. */
export function hasForeignFigures(accounts: { broker: BrokerId }[], trades: { broker: BrokerId }[], inputs?: TaxInputs) {
  return [...accounts, ...trades].some((row) => row.broker !== 'xtb') || !!(inputs?.losses.length || inputs?.dividends.length || inputs?.statements.length);
}

/** A country with nothing to show, such as the one behind "eToro paid no dividends". */
export const shownCountries = (year: KnownYear) =>
  year.countries.filter((c) => c.sales || c.gains || c.losses || c.dividends.gross || c.dividends.withheld || c.carriedUsed || c.lossLeft || c.leftOut || c.carryUnknown);

export function countryLines(c: KnownYear['countries'][number]): [string, number][] {
  return [
    ['Gains', c.gains],
    ['Losses', c.losses],
    ['Net', c.net],
    ['Earlier losses used', c.carriedUsed],
    ['Gains taxed', c.taxable],
    ['Tax on gains', c.tax],
    ['New loss to declare', c.newLoss],
    ['Losses left for later', c.lossLeft],
    ['Dividends before tax', c.dividends.gross],
    ['Tax withheld abroad', c.dividends.withheld],
    ['Dividend tax still due', c.dividends.due],
  ];
}

const leftOutLine = (row: KnownYear['leftOut'][number]) => `${omitted[row.what]} left out: ${row.amount} ${row.currency}, with no exchange rate.`;
export const leftOutLines = (year: KnownYear) => year.leftOut.map(leftOutLine);

export const rateNote = 'Gains are turned into lei at the year’s average rate. It isn’t settled that this is the right rate for gains.';

/** One line for each rule these figures rest on that isn't settled, where it matters to them */
export function unsettled(year: KnownYear) {
  return [
    `${ruleName[year.rule]} counts for gains. It isn’t settled which should.`,
    ...(year.leiRates.length ? [rateNote] : []),
    ...year.gaps.filter((g) => g.code === 'assignedPremium' || g.code === 'cfdFigures').map(describeGap),
  ];
}

const gainLabels = ['Gains', 'Losses', 'Net', 'Gains taxed', 'Tax on gains', 'New loss to declare', 'Losses left for later'];

/** A country's figures for the declaration. Null: not fully known. */
export function declarationLines(year: KnownYear, c: KnownYear['countries'][number]): [string, number | null][] {
  const carried = c.carryUnknown || (c.gainsPartial && year.carried.some((l) => l.country === c.country));
  // With no treaty figure, how much of the tax kept abroad counts isn't known
  const due = c.dividendsPartial || (c.dividends.treatyRate === null && c.dividends.withheld > 0);
  const unknown: Record<string, boolean> = {
    Gains: c.gainsPartial,
    Losses: c.gainsPartial,
    Net: c.gainsPartial,
    'Earlier losses used': carried,
    'Gains taxed': c.gainsPartial || carried,
    'Tax on gains': c.gainsPartial || carried,
    'New loss to declare': c.gainsPartial,
    'Losses left for later': c.gainsPartial || carried,
    'Dividends before tax': c.dividendsPartial,
    'Tax withheld abroad': c.dividendsPartial,
    'Dividend tax still due': due,
  };
  // Worked out, though on a gain or loss that can be another figure for tax
  const provisional = (label: string) => !!c.unsure && (gainLabels.includes(label) || (label === 'Earlier losses used' && c.carriedUsed > 0));
  return countryLines(c).map(([label, value]) => (unknown[label] ? [label, null] : [provisional(label) ? `${label}, not final` : label, value]));
}

export const amount = (value: number | null) => (value === null ? 'Unknown' : lei(value));

const cryptoLabel = (year: KnownYear, label: string) => (year.crypto.unsure && !year.partial.crypto ? `${label}, not final` : label);
export const cryptoLines = (year: KnownYear): [string, number | null][] => [
  [cryptoLabel(year, 'Gains taxed'), year.partial.crypto ? null : year.crypto.taxable],
  [cryptoLabel(year, 'Tax'), year.partial.crypto ? null : year.crypto.tax],
];

/** Said in place of the countries when there are none and something is missing */
export const nothingListed = (year: KnownYear) =>
  year.partial.gains || year.partial.dividends ? 'Gains and dividends: Unknown' : `No gains, losses or dividends are known for ${year.year}.`;

/** The totals as the declaration can take them: "Unknown" rather than what's known so far */
export function declarationTotals(year: KnownYear) {
  const unsure =
    (year.cass.certainty === 'unknown' && !year.cass.gainsOnly) ||
    year.partial.gains ||
    year.partial.crypto ||
    year.countries.some((c) => c.carryUnknown) ||
    year.gaps.some((g) => g.code === 'treatyUnknown');
  return {
    tax: unsure ? { value: 'Unknown', note: 'Not everything needed is known. See what is still to do.' } : taxHeadline(year),
    cass: year.cass.certainty === 'unknown' ? 'Unknown' : cassHeadline(year).value,
  };
}

/** What the helper's figures don't do for the owner. */
export function byHand(year: KnownYear) {
  return [
    'Copy the figures into the declaration yourself and send it. The app does neither.',
    'Add anything from XTB or elsewhere that belongs on the declaration.',
    ...splitGaps(year).toCheck.map(describeGap),
    ...leftOutLines(year),
    ...unsettled(year),
  ];
}

/** The declaration list as plain text, to copy. */
export function declarationText(year: KnownYear) {
  const { tax, cass } = declarationTotals(year);
  const block = (title: string, lines: string[]) => [title, ...lines].join('\n');
  const countries = shownCountries(year);
  return [
    block(`Tax for ${year.year}, declare by ${longDate(year.declareBy)}`, [
      `Country choice: ${ruleName[year.rule]}`,
      xtbNote,
      estimateNote,
      ...(year.complete ? [] : ['The year isn’t over.']),
    ]),
    ...(countries.length ? [] : [nothingListed(year)]),
    ...countries.map((c) => block(countryName(c.country), declarationLines(year, c).map(([label, value]) => `${label}: ${amount(value)}`))),
    block('Crypto', cryptoLines(year).map(([label, value]) => `${label}: ${amount(value)}`)),
    block('Totals', [`Tax: ${tax.value}. ${tax.note}`, `CASS: ${cass} (${xtbNote})`]),
    block('Still to do by hand', byHand(year)),
  ].join('\n\n');
}
