import type { CountryRule, RealTaxYear, TaxInputs, TaxKind } from '../api/types.ts';
import { loadMarket } from '../book/market.ts';
import type { Book, BookAccount, BookDividend } from '../book/types.ts';
import type { Prices } from '../prices/types.ts';
import { closeLoss, type CloseLoss } from './close-loss.ts';
import { dayIn, lastSellDay } from './dates.ts';
import { rulesFor } from './rules.ts';
import { previewImport, readActivityStatement, type StatementPreview } from './statement.ts';
import type { TaxStore } from './store.ts';
import type { TaxTrade } from './trades.ts';
import { computeYear, type YearData } from './year.ts';

/** Gathers what the calculations need and saves what the owner types. Everything is passed in. */
export interface TaxDeps {
  book: Book;
  store: () => TaxStore;
  prices: Pick<Prices, 'leiFor' | 'quote' | 'facts' | 'rate'>;
  now: () => Date;
  /** Adds trades and dividends without touching holdings, making an empty account if there is none */
  addHistory: (trades: TaxTrade[], dividends: BookDividend[], asOf: string) => Promise<void>;
  /** Tells the screens to ask again */
  changed: () => Promise<void>;
}

const home = 'Europe/Bucharest';
const other = (rule: CountryRule): CountryRule => (rule === 'issuer' ? 'broker' : 'issuer');

export function createTaxService(deps: TaxDeps) {
  async function gather(year: number, rule: CountryRule) {
    const [all, inputs] = await Promise.all([deps.book.everything(), deps.store().read()]);
    const trades = all.trades as TaxTrade[];
    // Every year an old loss may have been used in needs its own rates
    const first = Math.min(year, ...inputs.losses.filter((l) => l.year < year && year - l.year <= 10).map((l) => l.leftAtStartOf ?? l.year + 1));
    const currencies = new Set([
      ...trades.map((t) => t.currency),
      ...all.dividends.map((d) => d.currency),
      ...inputs.dividends.map((d) => d.currency),
      ...all.accounts.flatMap((a) => a.holdings.map((h) => h.currency)),
    ]);
    currencies.delete('RON');
    currencies.delete('XXX');
    const rates = new Map<string, number>();
    const asked: Promise<void>[] = [];
    for (let y = first; y <= year; y++) {
      for (const c of currencies) {
        asked.push(
          deps.prices.leiFor(c, y).then((r) => {
            if (r.ok) rates.set(`${c}:${y}`, r.value.average);
          }),
        );
      }
    }
    await Promise.all(asked);
    const data: YearData = {
      year,
      rule,
      accounts: all.accounts,
      trades,
      dividends: all.dividends,
      inputs,
      rate: (c, y) => rates.get(`${c}:${y}`) ?? null,
      today: dayIn(deps.now(), home),
    };
    return { data, currencies: [...currencies].sort() };
  }

  async function year(y: number, rule: CountryRule): Promise<RealTaxYear> {
    const base = { kind: 'real' as const, year: y, currency: 'RON' as const, rule };
    const rules = rulesFor(y);
    if (!rules) return { ...base, known: false };
    const { data, currencies } = await gather(y, rule);
    const figures = computeYear(data)!;
    const second = computeYear({ ...data, rule: other(rule) })!;
    const split = (f: typeof figures) => JSON.stringify(f.countries.map((c) => [c.country, c.net, c.tax, c.dividends.due]));
    return {
      ...base,
      ...figures,
      known: true,
      complete: data.today > `${y}-12-31`,
      declareBy: rules.declareBy,
      lastSellDay: lastSellDay(y),
      rates: { gains: rules.gainsRate, dividends: rules.dividendRate, crypto: rules.cryptoRate, cass: rules.cass.rate },
      sources: rules.sources,
      leiRates: currencies.map((c) => {
        const typed = data.inputs.rates.find((r) => r.year === y && r.currency === c);
        return { currency: c, rate: typed?.rate ?? data.rate(c, y), typed: !!typed };
      }),
      other: { rule: other(rule), taxDue: second.totals.taxDue, cass: second.cass.contribution },
      rulesDiffer: figures.totals.taxDue !== second.totals.taxDue || figures.cass.contribution !== second.cass.contribution || split(figures) !== split(second),
    };
  }

  async function edit(change: (inputs: TaxInputs) => TaxInputs) {
    await deps.store().change(change);
    await deps.changed().catch(() => {});
  }
  /** The list without the row that has these values, with the new one if any. */
  const put = <T>(list: T[], same: (row: T) => boolean, next: T | null) => [...list.filter((r) => !same(r)), ...(next ? [next] : [])];

  return {
    year,
    inputs: () => deps.store().read(),

    /** A loss already declared for `lossYear`, in lei. Null removes it. */
    setLoss(lossYear: number, country: string, loss: { amount: number; leftAtStartOf?: number | null } | null) {
      const next = loss && { year: lossYear, country, amount: loss.amount, leftAtStartOf: loss.leftAtStartOf ?? null };
      return edit((i) => ({ ...i, losses: put(i.losses, (r) => r.year === lossYear && r.country === country, next) }));
    },
    /** Lei. 0 says "none"; null removes the answer. */
    setOtherIncome(y: number, amount: number | null) {
      return edit((i) => ({ ...i, otherIncome: put(i.otherIncome, (r) => r.year === y, amount === null ? null : { year: y, amount }) }));
    },
    setEtoroDividends(y: number, country: string, currency: string, paid: { gross: number; withheld: number } | null) {
      const next = paid && { year: y, country, currency, gross: paid.gross, withheld: paid.withheld };
      return edit((i) => ({ ...i, dividends: put(i.dividends, (r) => r.year === y && r.country === country && r.currency === currency, next) }));
    },
    /** Lei for one unit. Null goes back to Yahoo's average. */
    setRate(y: number, currency: string, rate: number | null) {
      return edit((i) => ({ ...i, rates: put(i.rates, (r) => r.year === y && r.currency === currency, rate === null ? null : { year: y, currency, rate }) }));
    },
    /** "Same trade" (or dividend) is true, "two" false, for a flagged pair. Null takes the answer back. */
    settle(key: string, same: boolean | null) {
      return edit((i) => ({ ...i, answers: put(i.answers ?? [], (a) => a.key === key, same === null ? null : { key, same }) }));
    },
    setInstrument(holding: string, what: { kind: TaxKind | null; country: string | null } | null) {
      const next = what && (what.kind || what.country) ? { holding, kind: what.kind, country: what.country } : null;
      return edit((i) => ({ ...i, instruments: put(i.instruments, (r) => r.holding === holding, next) }));
    },

    /** Reads the file and says what saving would add. Saves nothing. */
    async previewStatement(text: string): Promise<StatementPreview> {
      const statement = readActivityStatement(text);
      const all = await deps.book.everything();
      return previewImport(statement, all.trades, all.dividends);
    },
    async saveStatement(preview: StatementPreview) {
      const { statement } = preview;
      // Worked out again: a refresh may have added trades since the preview
      const all = await deps.book.everything();
      const now = previewImport(statement, all.trades, all.dividends);
      await deps.addHistory([...now.newTrades, ...now.completed], [...now.newDividends, ...now.confirmed], statement.to);
      await deps.store().change((i) => {
        const instruments = [...i.instruments];
        // What the file says about a thing; what was typed stays
        for (const s of statement.instruments) {
          if (s.kind && !instruments.some((x) => x.holding === s.holding)) instruments.push({ holding: s.holding, kind: s.kind, country: null });
        }
        const same = (s: TaxInputs['statements'][number]) => s.from === statement.from && s.to === statement.to;
        // The same dates read whole once stay covered, whatever a later copy of the file is like
        // An earlier reading of these dates counts only while what it brought is still there
        const saved = new Set([...all.trades, ...now.newTrades, ...all.dividends, ...now.newDividends].map((x) => x.id));
        const before = i.statements.find((s) => same(s) && s.ids?.every((id) => saved.has(id)));
        // The same dates read whole once stay covered, whatever a later copy of the file is like
        const lost = Math.min(statement.skipped.unreadable, ...(before ? [before.unreadable ?? 0] : []));
        const ids = [...new Set([...(before?.ids ?? []), ...now.standing])];
        const span = { from: statement.from, to: statement.to, trades: statement.trades.length, ids, ...(lost > 0 && { unreadable: lost }) };
        return { ...i, instruments, statements: put(i.statements, same, span) };
      });
      await deps.changed().catch(() => {});
    },

    /** Close a loss, for the current year. Null when the year has no rules. */
    async closeLoss(rule: CountryRule, picks: Record<string, number> = {}): Promise<CloseLoss | null> {
      const now = deps.now();
      const current = Number(dayIn(now, home).slice(0, 4));
      if (!rulesFor(current)) return null;
      const { data } = await gather(current, rule);
      const foreign: BookAccount[] = data.accounts.filter((a) => a.broker !== 'xtb');
      const market = await loadMarket(foreign, 'RON', deps.prices as Prices);
      return closeLoss(data, market, now, picks);
    },
  };
}

export type TaxService = ReturnType<typeof createTaxService>;
