import { useState } from 'react';
import { View } from 'react-native';
import type { RealTaxYear, TaxInputs, TaxKind } from '@/api/types';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Panel } from '@/components/Section';
import { Text } from '@/components/Text';
import type { ConfirmedNumber } from '@/logic/numbers';
import { tax } from '@/tax/app';
import { TaxInputError } from '@/tax/store';
import { space } from '@/theme/tokens';
import { readAmount, readCountry, readCurrency, readYear } from './entry';
import { brokerName, countryName, holdingName, kindName, lei, xtbNote } from './presentation';
import { AmountProblem, Choices, Field, TaxAction } from './ui';

export interface FormProps {
  year: number;
  /** The current year in Romania */
  current: number;
  inputs: TaxInputs;
  figures: RealTaxYear | undefined;
  held: { id: string; broker: string; name: string }[];
  /** Also of what is no longer held */
  names: { id: string; name: string }[];
  /** Holdings that paid a dividend this year without saying its country */
  paid: string[];
  /** The currency or holding to start on */
  item?: string;
}

function useSave() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed?: boolean }>();
  async function run(task: () => Promise<unknown>, done: string, after?: () => void) {
    setBusy(true);
    setMessage(undefined);
    try {
      await task();
      setMessage({ text: done });
      after?.();
    } catch (error) {
      setMessage({ text: error instanceof TaxInputError ? error.message : 'It couldn’t be saved. Try again.', failed: true });
    } finally {
      setBusy(false);
    }
  }
  const shown = message && (
    <Text accessibilityLiveRegion="polite" tone={message.failed ? 'loss' : 'ink'} weight="semibold">
      {message.text}
    </Text>
  );
  return { busy, run, shown, clear: () => setMessage(undefined) };
}

/** A typed number, and the choice between two readings of it. */
function useAmount(initial: number | null = null, positive = false) {
  const start = initial === null ? '' : String(initial);
  const [text, setText] = useState(start);
  const [confirmed, setConfirmed] = useState<ConfirmedNumber | null>(initial === null ? null : { forText: start, value: initial });
  const read = readAmount(text, { positive, confirmed });
  return {
    text,
    read,
    value: read.status === 'ok' ? read.value : null,
    setText,
    pick: (value: number) => setConfirmed({ forText: text.trim(), value }),
    set(next: number | null) {
      const shown = next === null ? '' : String(next);
      setText(shown);
      setConfirmed(next === null ? null : { forText: shown, value: next });
    },
  };
}

function AmountField({ label, amount, hint }: { label: string; amount: ReturnType<typeof useAmount>; hint?: string }) {
  return (
    <View style={{ gap: space.s }}>
      <Field label={label} value={amount.text} onChange={amount.setText} hint={hint} />
      <AmountProblem read={amount.read} onPick={amount.pick} />
    </View>
  );
}

function RemoveButton({ label, what, busy, onRemove }: { label: string; what: string; busy: boolean; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <TaxAction label={label} accessibilityLabel={`${label}: ${what}`} disabled={busy} onPress={() => setAsking(true)} />
      <ConfirmDialog
        visible={asking}
        title="Remove this?"
        message={what}
        onCancel={() => setAsking(false)}
        choices={[{ label: 'Remove', tone: 'danger', onPress: () => { setAsking(false); onRemove(); } }]}
      />
    </>
  );
}

function CountryField({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const code = readCountry(value);
  return (
    <View style={{ gap: space.s }}>
      <Field label="Country, two letters" value={value} onChange={onChange} keyboard="default" capitals hint={code ? countryName(code) : 'For example US or IE.'} />
      <Choices>
        {['US', 'IE', 'CY', 'GB', 'DE', 'NL'].map((option) => (
          <TaxAction key={option} label={option} accessibilityLabel={countryName(option)} selected={code === option} onPress={() => onChange(option)} />
        ))}
      </Choices>
    </View>
  );
}

export function OtherIncomeForm({ year, inputs }: FormProps) {
  const saved = inputs.otherIncome.find((row) => row.year === year)?.amount ?? null;
  const amount = useAmount(saved);
  const save = useSave();
  return (
    <>
      <Text>Income in {year} from things like rent, without your investments. It counts toward CASS. {xtbNote}</Text>
      <Text weight="semibold">Saved: {saved === null ? 'not answered' : saved === 0 ? 'none' : lei(saved)}</Text>
      <AmountField label="Other income in lei" amount={amount} />
      <TaxAction label="Save" disabled={save.busy || amount.value === null} onPress={() => void save.run(() => tax.setOtherIncome(year, amount.value), 'Saved.')} />
      {saved !== 0 && (
        <TaxAction label="I had none" disabled={save.busy} onPress={() => void save.run(() => tax.setOtherIncome(year, 0), 'Saved: none.', () => amount.set(0))} />
      )}
      {saved !== null && (
        <RemoveButton label="Remove my answer" what={`Other income for ${year}`} busy={save.busy}
          onRemove={() => void save.run(() => tax.setOtherIncome(year, null), 'Removed. It is unanswered again.', () => amount.set(null))} />
      )}
      {save.shown}
    </>
  );
}

type Loss = TaxInputs['losses'][number];

export function LossForm({ year, current, inputs }: FormProps) {
  const [editing, setEditing] = useState<Loss | null>(null);
  const [lossYear, setLossYear] = useState(String(Math.min(year, current) - 1));
  const [country, setCountry] = useState('');
  const amount = useAmount(null, true);
  const [partly, setPartly] = useState(false);
  const [leftYear, setLeftYear] = useState('');
  const save = useSave();

  const from = readYear(lossYear, current - 1);
  const code = readCountry(country);
  const left = partly ? readYear(leftYear, current) : null;
  const leftFine = !partly || (left !== null && from !== null && left > from);
  const same = (a: Loss, b: { year: number; country: string }) => a.year === b.year && a.country === b.country;
  const replaces = from && code ? inputs.losses.find((row) => same(row, { year: from, country: code }) && !(editing && same(editing, row))) : undefined;
  const describe = (row: Loss) =>
    `${countryName(row.country)}, ${row.year}: ${lei(row.amount)}${row.leftAtStartOf ? ` left at the start of ${row.leftAtStartOf}` : ''}`;

  function clear() {
    setEditing(null);
    setCountry('');
    amount.set(null);
    setPartly(false);
    setLeftYear('');
  }
  async function write() {
    await tax.setLoss(from!, code!, { amount: amount.value!, leftAtStartOf: left });
    if (editing && !same(editing, { year: from!, country: code! })) await tax.setLoss(editing.year, editing.country, null);
  }

  return (
    <>
      <Text>A loss you already declared. It can lower gains from the same country for 5 years, or 7 if it’s from before 2024.</Text>
      {!inputs.losses.length && <Text tone="inkMuted">No losses typed in.</Text>}
      {[...inputs.losses].sort((a, b) => b.year - a.year).map((row) => (
        <Panel key={`${row.year}:${row.country}`}>
          <View style={{ gap: space.s, paddingVertical: space.m }}>
            <Text weight="semibold">{describe(row)}</Text>
            <Choices>
              <TaxAction label="Change" accessibilityLabel={`Change ${describe(row)}`} onPress={() => {
                save.clear();
                setEditing(row);
                setLossYear(String(row.year));
                setCountry(row.country);
                amount.set(row.amount);
                setPartly(row.leftAtStartOf !== null);
                setLeftYear(row.leftAtStartOf === null ? '' : String(row.leftAtStartOf));
              }} />
              <RemoveButton label="Remove" what={describe(row)} busy={save.busy}
                onRemove={() => void save.run(() => tax.setLoss(row.year, row.country, null), 'Removed.', clear)} />
            </Choices>
          </View>
        </Panel>
      ))}
      <Text variant="title" accessibilityRole="header">{editing ? 'Change the loss' : 'Add a loss'}</Text>
      <Field label="Year of the loss" value={lossYear} onChange={setLossYear} keyboard="number-pad" hint={from ? undefined : `A year up to ${current - 1}.`} />
      <CountryField value={country} onChange={setCountry} />
      <AmountField label="Loss in lei" amount={amount} />
      <Text variant="secondary" weight="semibold">The amount is</Text>
      <Choices>
        <TaxAction label="The whole loss" selected={!partly} onPress={() => setPartly(false)} />
        <TaxAction label="What was left later" selected={partly} onPress={() => setPartly(true)} />
      </Choices>
      {partly && (
        <Field label="Left at the start of year" value={leftYear} onChange={setLeftYear} keyboard="number-pad"
          hint={leftFine ? undefined : `A year after the loss, up to ${current}.`} />
      )}
      {replaces && <Text tone="loss">This replaces: {describe(replaces)}.</Text>}
      <TaxAction label="Save loss" disabled={save.busy || !from || !code || amount.value === null || !leftFine}
        onPress={() => void save.run(write, 'Saved.', clear)} />
      {editing && <TaxAction label="Stop changing" onPress={clear} />}
      {save.shown}
    </>
  );
}

type Paid = TaxInputs['dividends'][number];
/** "eToro paid no dividends" is a saved row of nought in lei, which needs no rate. */
const saidNone = (row: Paid) => row.currency === 'RON' && row.gross === 0 && row.withheld === 0;

export function DividendForm({ year, inputs }: FormProps) {
  const rows = inputs.dividends.filter((row) => row.year === year);
  const none = rows.find(saidNone);
  const paid = rows.filter((row) => !saidNone(row));
  const [editing, setEditing] = useState<Paid | null>(null);
  const [country, setCountry] = useState('US');
  const [currency, setCurrency] = useState('USD');
  const gross = useAmount();
  const withheld = useAmount();
  const save = useSave();

  const code = readCountry(country);
  const money = readCurrency(currency);
  const tooMuch = gross.value !== null && withheld.value !== null && withheld.value > gross.value;
  const same = (a: Paid, b: { country: string; currency: string }) => a.country === b.country && a.currency === b.currency;
  const replaces = code && money ? paid.find((row) => same(row, { country: code, currency: money }) && !(editing && same(editing, row))) : undefined;
  const describe = (row: Paid) => `${countryName(row.country)}: ${row.gross} ${row.currency} before tax, ${row.withheld} ${row.currency} withheld`;

  function clear() {
    setEditing(null);
    gross.set(null);
    withheld.set(null);
  }
  async function write() {
    await tax.setEtoroDividends(year, code!, money!, { gross: gross.value!, withheld: withheld.value! });
    if (editing && !same(editing, { country: code!, currency: money! })) await tax.setEtoroDividends(year, editing.country, editing.currency, null);
    if (none && !same(none, { country: code!, currency: money! })) await tax.setEtoroDividends(year, none.country, none.currency, null);
  }

  return (
    <>
      <Text>eToro doesn’t give your dividends. Enter the totals for {year}, one for each company country. eToro’s account statement has them.</Text>
      <Text weight="semibold">Saved: {none && !paid.length ? 'eToro paid none' : paid.length ? `${paid.length} ${paid.length === 1 ? 'total' : 'totals'}` : 'not answered'}</Text>
      {paid.map((row) => (
        <Panel key={`${row.country}:${row.currency}`}>
          <View style={{ gap: space.s, paddingVertical: space.m }}>
            <Text weight="semibold">{describe(row)}</Text>
            <Choices>
              <TaxAction label="Change" accessibilityLabel={`Change ${describe(row)}`} onPress={() => {
                save.clear();
                setEditing(row);
                setCountry(row.country);
                setCurrency(row.currency);
                gross.set(row.gross);
                withheld.set(row.withheld);
              }} />
              <RemoveButton label="Remove" what={describe(row)} busy={save.busy}
                onRemove={() => void save.run(() => tax.setEtoroDividends(year, row.country, row.currency, null), 'Removed.', clear)} />
            </Choices>
          </View>
        </Panel>
      ))}
      {!paid.length && !none && (
        <TaxAction label="eToro paid no dividends" disabled={save.busy}
          onPress={() => void save.run(() => tax.setEtoroDividends(year, 'US', 'RON', { gross: 0, withheld: 0 }), 'Saved: none.')} />
      )}
      {none && (
        <RemoveButton label="Remove “none”" what={`eToro paid no dividends in ${year}`} busy={save.busy}
          onRemove={() => void save.run(() => tax.setEtoroDividends(year, none.country, none.currency, null), 'Removed.')} />
      )}
      <Text variant="title" accessibilityRole="header">{editing ? 'Change the total' : 'Add a total'}</Text>
      <CountryField value={country} onChange={setCountry} />
      <Field label="Currency, three letters" value={currency} onChange={setCurrency} keyboard="default" capitals />
      <AmountField label="Dividends before tax" amount={gross} />
      <AmountField label="Tax withheld abroad" amount={withheld} hint="Enter 0 if none was withheld." />
      {tooMuch && <Text tone="loss">The tax withheld can’t be more than the dividends.</Text>}
      {replaces && <Text tone="loss">This replaces: {describe(replaces)}.</Text>}
      <TaxAction label="Save dividends" disabled={save.busy || !code || !money || gross.value === null || withheld.value === null || tooMuch}
        onPress={() => void save.run(write, 'Saved.', clear)} />
      {editing && <TaxAction label="Stop changing" onPress={clear} />}
      {save.shown}
    </>
  );
}

export function RateForm({ year, inputs, figures, item }: FormProps) {
  const used = figures?.known && figures.year === year ? figures.leiRates : [];
  const typed = inputs.rates.filter((row) => row.year === year);
  const currencies = [...new Set([...used.map((r) => r.currency), ...typed.map((r) => r.currency), ...(item ? [item] : [])])].sort();
  const [currency, setCurrency] = useState(item ?? typed[0]?.currency ?? currencies[0] ?? '');
  const code = readCurrency(currency);
  const own = typed.find((row) => row.currency === code);
  const average = used.find((row) => row.currency === code && !row.typed)?.rate;
  const rate = useAmount(inputs.rates.find((r) => r.year === year && r.currency === currency)?.rate ?? null, true);
  const save = useSave();
  const choose = (next: string) => {
    setCurrency(next);
    rate.set(inputs.rates.find((r) => r.year === year && r.currency === next)?.rate ?? null);
    save.clear();
  };

  return (
    <>
      <Text>How many lei one unit was worth in {year}, on average. The app uses Yahoo’s average unless you enter the official one here.</Text>
      <Choices>
        {currencies.map((option) => (
          <TaxAction key={option} label={option} selected={option === code} onPress={() => choose(option)} />
        ))}
      </Choices>
      <Field label="Currency, three letters" value={currency} onChange={choose} keyboard="default" capitals hint={code === 'RON' ? 'Lei need no rate.' : undefined} />
      {code && code !== 'RON' && (
        <>
          <Text weight="semibold">
            {own ? `You typed ${own.rate} lei.` : average ? `Using the average: ${average.toFixed(4)} lei.` : 'There’s no rate yet.'}
          </Text>
          <AmountField label={`Lei for 1 ${code}`} amount={rate} />
          <TaxAction label="Save rate" disabled={save.busy || rate.value === null} onPress={() => void save.run(() => tax.setRate(year, code, rate.value), 'Saved.')} />
          {own && (
            <RemoveButton label="Remove my rate" what={`Your ${code} rate for ${year}`} busy={save.busy}
              onRemove={() => void save.run(() => tax.setRate(year, code, null), 'Removed.', () => rate.set(null))} />
          )}
        </>
      )}
      {save.shown}
    </>
  );
}

const kinds: TaxKind[] = ['share', 'fund', 'option', 'cfd', 'crypto'];

export function InstrumentForm({ year, inputs, figures, held, names, paid, item }: FormProps) {
  const results = figures?.known && figures.year === year ? figures.results : [];
  const ids = [
    ...new Set([
      ...results.map((r) => r.holding),
      ...paid,
      ...held.filter((h) => h.broker !== 'xtb').map((h) => h.id),
      ...inputs.instruments.map((i) => i.holding),
      ...(item ? [item] : []),
    ]),
  ];
  const unknown = new Set([
    ...results.filter((r) => !r.kind || (r.country === '?' && r.kind !== 'crypto')).map((r) => r.holding),
    ...paid.filter((holding) => !inputs.instruments.some((i) => i.holding === holding && i.country)),
  ]);
  // The same company can be at both brokers
  const at = (holding: string) => {
    const broker = held.find((h) => h.id === holding)?.broker ?? results.find((r) => r.holding === holding)?.broker;
    return broker === 'ibkr' || broker === 'etoro' ? ` · ${brokerName[broker]}` : '';
  };
  ids.sort((a, b) => Number(unknown.has(b)) - Number(unknown.has(a)) || holdingName(a, names).localeCompare(holdingName(b, names)));
  const [id, setId] = useState(item);

  if (!id) {
    return (
      <>
        <Text>Say what something is, or which country it counts in, when the data doesn’t. Pick one.</Text>
        {!ids.length && <Text tone="inkMuted">There’s nothing to pick for {year}.</Text>}
        {ids.map((option) => (
          <TaxAction key={option} onPress={() => setId(option)}
            label={`${holdingName(option, names)}${names.some((h) => h.id === option) ? at(option) : ''}${unknown.has(option) ? ' · something unknown' : ''}${inputs.instruments.some((i) => i.holding === option) ? ' · you entered' : ''}`} />
        ))}
      </>
    );
  }
  return (
    <InstrumentFields key={id} id={id} name={holdingName(id, names)} saved={inputs.instruments.find((i) => i.holding === id)}
      found={results.find((r) => r.holding === id)} onBack={() => setId(undefined)} />
  );
}

function InstrumentFields({ id, name, saved, found, onBack }: {
  id: string;
  name: string;
  saved: TaxInputs['instruments'][number] | undefined;
  found: { kind: TaxKind | null; country: string; on: string } | undefined;
  onBack: () => void;
}) {
  const [kind, setKind] = useState(saved?.kind ?? null);
  const [country, setCountry] = useState(saved?.country ?? '');
  const save = useSave();
  const code = readCountry(country);
  const badCountry = country.trim() !== '' && !code;

  return (
    <>
      <Text variant="title" accessibilityRole="header">{name}</Text>
      {found && <Text>Now counted as: {found.kind ? kindName[found.kind] : 'type unknown'}, {countryName(found.country)}.</Text>}
      <Text variant="secondary" weight="semibold">What it is</Text>
      <Choices>
        <TaxAction label="As the data says" selected={kind === null} onPress={() => setKind(null)} />
        {kinds.map((option) => (
          <TaxAction key={option} label={kindName[option]} selected={kind === option} onPress={() => setKind(option)} />
        ))}
      </Choices>
      <CountryField value={country} onChange={setCountry} />
      <Text variant="secondary" tone="inkMuted">
        Leave empty to use what the data says. The country applies to gains with the company’s country choice, not to CFDs or dividends.
      </Text>
      {badCountry && <Text tone="loss">A country is two letters.</Text>}
      <TaxAction label="Save" disabled={save.busy || badCountry || (!kind && !code)}
        onPress={() => void save.run(() => tax.setInstrument(id, { kind, country: code }), 'Saved.')} />
      {saved && (
        <RemoveButton label="Remove what I entered" what={`What you entered for ${name}`} busy={save.busy}
          onRemove={() => void save.run(() => tax.setInstrument(id, null), 'Removed.', () => { setKind(null); setCountry(''); })} />
      )}
      <TaxAction label="Pick something else" onPress={onBack} />
      {save.shown}
    </>
  );
}
