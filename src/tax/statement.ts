import type { TaxKind } from '../api/types.ts';
import { mergePayment } from '../book/payments.ts';
import type { BookDividend, PaymentRow, TradeOption } from '../book/types.ts';
import { currenciesAt, yahooFromIbkr } from '../brokers/yahooCodes.ts';
import { fromFile, isMarked, markedId, matchSources, unmarked } from '../book/cancelled.ts';
import { majorCurrency, unitsPerMajor } from '../prices/parse.ts';
import { matchDividends } from './year.ts';
import { countedTrades, type TaxTrade } from './trades.ts';

/**
 * An Interactive Brokers activity statement (CSV, English) into the book's trades and dividends, as
 * an older reader did. Only these sections are looked at: the period, trades, instrument
 * information, dividends and withholding. The name and account number are never read.
 */

export const maxStatementBytes = 20_000_000;

export class StatementError extends Error {}

export interface ImportedStatement {
  from: string;
  to: string;
  trades: TaxTrade[];
  dividends: BookDividend[];
  instruments: { holding: string; kind: TaxKind | null; name: string }[];
  skipped: {
    /** Currency exchanges */
    forex: number;
    /** No instrument number or unreadable figures: nothing is guessed */
    unreadable: number;
    /** Capital handed back or new shares, which aren't dividends */
    otherPayments: number;
  };
}

export function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows;
}

const number = (text: string | undefined) => {
  const t = (text ?? '').replace(/,/g, '').trim();
  return t === '' || !Number.isFinite(Number(t)) ? null : Number(t);
};

const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
function periodDay(text: string | undefined) {
  const m = /^\s*([A-Za-z]+) (\d{1,2}), (\d{4})\s*$/.exec(text ?? '');
  const month = m ? months.indexOf(m[1].toLowerCase()) + 1 : 0;
  return m && month ? `${m[3]}-${String(month).padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
}

const wanted = new Set(['Statement', 'Trades', 'Financial Instrument Information', 'Dividends', 'Withholding Tax', 'Cash Report']);
const totals = new Set(['SubTotal', 'Total', 'Notes']);
const rowKinds = new Set(['Order', 'Trade', 'ClosedLot', 'Execution', 'SymbolSummary', 'AssetSummary', 'Lot', 'WashSale']);
interface Listing {
  row: Record<string, string>;
  category: string;
  id: string;
  isin: string;
  kind: TaxKind | null;
  name: string;
}
const classOf = (category = '') =>
  /option/i.test(category) ? 'option' : /cfd/i.test(category) ? 'cfd' : /crypto/i.test(category) ? 'crypto' : /stock/i.test(category) ? 'stock' : category.trim().toLowerCase();

/** What an option is on, from its own row or else its name, "AAPL 20MAR26 190 P". Nothing when a detail is missing. */
function optionOf(listing: Listing, symbol: string, share: Listing | null, currency: string, units: number): TradeOption | undefined {
  const m = /^(.+) (\d{2})([A-Z]{3})(\d{2}) ([\d.]+) ([PC])$/.exec(symbol);
  const month = m ? months.findIndex((x) => x.startsWith(m[3].toLowerCase())) + 1 : 0;
  const { row } = listing;
  const expiry = /^\d{4}-\d{2}-\d{2}$/.test(row.Expiry ?? '') ? row.Expiry : m && month ? `20${m[4]}-${String(month).padStart(2, '0')}-${m[2]}` : null;
  const strike = number(row.Strike) ?? number(m?.[5]);
  const multiplier = number(row.Multiplier);
  const right = /^(P|C)/i.exec(row.Type ?? '')?.[1].toUpperCase() ?? m?.[6];
  if (!expiry || !strike || !multiplier || !right || strike < 0 || multiplier < 0) return undefined;
  const on = row.Underlying?.trim() || m?.[1] || null;
  return {
    underlying: share?.id ? `ibkr:${share.id}` : null,
    code: yahooFromIbkr(on, share?.row['Listing Exch'] ?? null, currency),
    symbol: on,
    kind: right === 'P' ? 'put' : 'call',
    strike: strike / units,
    expiry,
    multiplier,
  };
}

const isinCountry = (isin: string | undefined) => (isin && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) && !isin.startsWith('XS') ? isin.slice(0, 2) : null);
const round = (x: number) => Math.round(x * 1e8) / 1e8;

export function readActivityStatement(text: string): ImportedStatement {
  if (text.length > maxStatementBytes) throw new StatementError('That file is too large for a statement.');
  const sections: Record<string, Record<string, string>[]> = {};
  const heads: Record<string, string[]> = {};
  let garbled = 0;
  for (const [section, type, ...cells] of parseCsv(text.replace(/^\uFEFF/, ''))) {
    if (!wanted.has(section)) continue;
    if (type === 'Header') heads[section] = cells;
    else if (type === 'Data' && heads[section]) (sections[section] ||= []).push(Object.fromEntries(heads[section].map((h, i) => [h, cells[i]])));
    // A dated line of an unknown kind may be a trade or payment the file lost
    else if (!totals.has(type) && section !== 'Statement' && section !== 'Cash Report' && cells.some((c) => /^\d{4}-\d{2}-\d{2}\b/.test(c))) garbled++;
  }
  const title = sections.Statement?.find((r) => r['Field Name'] === 'Title')?.['Field Value'] ?? '';
  const some = !!(sections.Trades || sections.Dividends || sections['Withholding Tax'] || sections['Financial Instrument Information']);
  // A year without a single trade or payment has none of these sections
  if (!sections.Statement || !(some || /^\s*activity statement/i.test(title))) {
    throw new StatementError('This doesn’t look like an Interactive Brokers activity statement. Export it as CSV, in English.');
  }
  // The cash report adds up what moved: a file made without the trades or payments themselves says so there
  const moved = (label: RegExp) => (sections['Cash Report'] ?? []).some((r) => label.test(r['Currency Summary'] ?? '') && number(r.Total));
  for (const [section, label] of [['Trades', /^Trades \((Sales|Purchase)\)/i], ['Dividends', /^(Dividends|Payment In Lieu)/i], ['Withholding Tax', /^Withholding Tax/i]] as const) {
    if (!sections[section] && !garbled && moved(label)) {
      throw new StatementError(`This statement was made without its ${section === 'Trades' ? 'trades' : 'dividends and tax withheld'}. Download the full activity statement.`);
    }
  }
  const period = sections.Statement.find((r) => r['Field Name'] === 'Period')?.['Field Value'] ?? '';
  const [start, end] = period.split(' - ');
  const from = periodDay(start);
  const to = periodDay(end ?? start);
  if (!from || !to) throw new StatementError('The statement doesn’t say which dates it covers.');

  const info = new Map<string, Listing[]>();
  for (const r of sections['Financial Instrument Information'] ?? []) {
    const category = classOf(r['Asset Category']);
    const kind: TaxKind | null = category === 'stock' ? (/ETF|FUND/i.test(r.Type ?? '') ? 'fund' : 'share') : category === 'option' || category === 'cfd' || category === 'crypto' ? category : null;
    for (const name of (r.Symbol ?? '').split(',').map((s) => s.trim())) {
      if (!name) continue;
      const listing = { row: r, category, id: (r.Conid ?? '').trim(), isin: (r['Security ID'] ?? '').trim(), kind, name: r.Description || name };
      const same = info.get(name) ?? [];
      // A later row about the same thing takes the place of the earlier one
      info.set(name, [...same.filter((s) => s.id !== listing.id || s.category !== category), listing]);
    }
  }
  /** What a trade row is about. One symbol can stand for a share and a CFD, or for listings in two currencies. */
  const listingOf = (symbol: string, category: string, currency: string) => {
    const same = (info.get(symbol) ?? []).filter((l) => l.category === category);
    if (same.length < 2) return same[0] ?? null;
    const fits = same.map((l) => currenciesAt(l.row['Listing Exch'] ?? '')?.includes(currency) ?? null);
    return fits.filter((f) => f).length === 1 && !fits.includes(null) ? same[fits.indexOf(true)] : null;
  };
  /** The share an option or CFD is on, when the file leaves no doubt */
  const shareOf = (symbol: string, currency: string) => listingOf(symbol, 'stock', currency);
  const countryOf = (listing: Listing, symbol: string, currency: string) =>
    isinCountry(listing.isin) ?? isinCountry(shareOf(listing.row.Underlying ?? '', currency)?.isin) ?? (listing.category === 'stock' ? null : (isinCountry(shareOf(symbol.split(' ')[0], currency)?.isin) ?? null));

  const out: ImportedStatement = { from, to, trades: [], dividends: [], instruments: [], skipped: { forex: 0, unreadable: garbled, otherPayments: 0 } };
  const seenHoldings = new Set<string>();
  const occurrences = new Map<string, number>();

  const rows = sections.Trades ?? [];
  // "Order" rows add up their "Trade" rows; counting both would double it
  const level = rows.some((r) => r.DataDiscriminator === 'Order') ? 'Order' : 'Trade';
  for (const r of rows) {
    if (r.DataDiscriminator !== level) {
      if (!rowKinds.has(r.DataDiscriminator ?? '')) out.skipped.unreadable++;
      continue;
    }
    if (/forex/i.test(r['Asset Category'] ?? '')) {
      out.skipped.forex++;
      continue;
    }
    const symbol = r.Symbol ?? '';
    const at = /^(\d{4}-\d{2}-\d{2})(?:, ?(\d{2}:\d{2}:\d{2}))?$/.exec((r['Date/Time'] ?? '').trim());
    const raw = r.Currency ?? '';
    const qty = number(r.Quantity);
    const price = number(r['T. Price']);
    const listing = listingOf(symbol, classOf(r['Asset Category']), majorCurrency(raw));
    const conid = listing?.id;
    if (!at || !qty || price === null || !listing || !conid || !/^[A-Za-z]{3}$/.test(raw)) {
      out.skipped.unreadable++;
      continue;
    }
    const units = unitsPerMajor(raw);
    const commission = number(r['Comm/Fee']);
    const realized = number(r['Realized P/L']);
    const holding = `ibkr:${conid}`;
    const { kind } = listing;
    const currency = majorCurrency(raw);
    const codes = (r.Code ?? '').split(/\s*;\s*/).map((c) => c.trim());
    const how = codes.includes('A') ? 'assigned' : codes.includes('Ex') ? 'exercised' : codes.includes('Ep') ? 'expired' : null;
    const option = kind === 'option' ? optionOf(listing, symbol, shareOf(listing.row.Underlying?.trim() || symbol.split(' ')[0], currency), currency, units) : undefined;
    const key = `csv:${conid}:${at[1]}T${at[2] ?? '00:00:00'}:${qty}:${price}`;
    const n = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, n);
    out.trades.push({
      // The code "Ca" marks a line that takes an earlier trade back
      id: `${key}:${n}${codes.includes('Ca') ? ':cancel' : ''}`,
      broker: 'ibkr',
      holding,
      form: kind === 'fund' ? 'etf' : kind,
      at: at[2] ? `${at[1]}T${at[2]}` : at[1],
      qty,
      price: price / units,
      fee: commission === null ? null : round(0 - commission / units),
      currency,
      realized: realized === null ? null : realized / units,
      country: countryOf(listing, symbol, currency),
      name: listing.name,
      ...(option && { option }),
      ...(how && { how }),
      ...(realized === 0 && codes.includes('C') && { closes: true as const }),
    });
    if (!seenHoldings.has(holding)) {
      seenHoldings.add(holding);
      out.instruments.push({ holding, kind, name: listing.name });
    }
  }

  // Rows read "KO(US1912161007) Cash Dividend USD 0.51 per Share (Ordinary Dividend)", tax ones end "- US Tax"
  const found = new Map<string, BookDividend & { rows: PaymentRow[] }>();
  const taxedBy = new Map<BookDividend, string>();
  for (const [name, isTax] of [['Dividends', false], ['Withholding Tax', true]] as const) {
    for (const r of sections[name] ?? []) {
      // Totals add up the rows above them
      if (/total/i.test(r.Currency ?? '')) continue;
      const description = r.Description ?? '';
      const m = /^\s*([^()]+?)\s*\(([A-Z]{2}[A-Z0-9]{9}\d)\)/.exec(description);
      const amount = number(r.Amount);
      if (amount === 0) continue;
      if (/return of capital|stock dividend|liquidation/i.test(description)) {
        if (!isTax) out.skipped.otherPayments++;
        continue;
      }
      // Tax is also taken from interest, which names no stock
      if (!m && isTax && /interest/i.test(description)) {
        out.skipped.otherPayments++;
        continue;
      }
      if (!m || amount === null) {
        out.skipped.unreadable++;
        continue;
      }
      const raw = r.Currency ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(r.Date ?? '') || !/^[A-Za-z]{3}$/.test(raw)) {
        out.skipped.unreadable++;
        continue;
      }
      const currency = majorCurrency(raw);
      const shares = (info.get(m[1]) ?? []).filter((l) => l.category === 'stock');
      // The number in the row says which listing paid; one that isn't there still has its own line
      const exact = shares.filter((l) => l.isin === m[2]);
      const share = exact.length > 1 ? shareOf(m[1], currency) : (exact[0] ?? (shares.length === 1 && !isinCountry(shares[0].isin) ? shares[0] : undefined));
      const key = share?.id || (shares.length ? `csv-${m[1]}-${m[2]}` : `csv-${m[1]}`);
      const id = `div:${key}:${r.Date}:${currency}`;
      const line = found.get(id) ?? { id, broker: 'ibkr' as const, holding: `ibkr:${key}`, paidOn: r.Date, gross: 0, withheld: 0, currency, country: isinCountry(m[2]), name: share?.name ?? m[1], rows: [] };
      const money = round(amount / unitsPerMajor(raw));
      line.rows.push({ gross: isTax ? 0 : money, withheld: isTax ? round(0 - money) : 0, from, to });
      if (isTax) {
        line.withheld = round(line.withheld - amount / unitsPerMajor(raw));
        // A foreign company's US listing is taxed at home
        const by = /- ([A-Z]{2}) Tax/.exec(r.Description)?.[1];
        if (by) taxedBy.set(line, by);
      } else line.gross = round(line.gross + amount / unitsPerMajor(raw));
      found.set(id, line);
    }
  }
  out.dividends = [...found.values()].map((d) => ({ ...d, country: taxedBy.get(d) ?? d.country }));
  return out;
}

export interface StatementPreview {
  statement: ImportedStatement;
  newTrades: TaxTrade[];
  /** Saved trades the file says more about than is kept: that it closed something, how it ended, its option */
  completed: TaxTrade[];
  /** Already saved, from the connection or an earlier statement */
  tradesAlreadyThere: number;
  /** Dividends to save, with the lines that correct a saved one */
  newDividends: BookDividend[];
  /** Saved dividends the file changes, or doesn't agree with: `unsure` then */
  corrections: { before: BookDividend; after: BookDividend }[];
  /** Lines that change no figure but say when a saved one was booked */
  confirmed: BookDividend[];
  dividendsAlreadyThere: number;
  /** What every row of the file is saved as, once the new ones are: see the statements of TaxInputs */
  standing: string[];
}

/**
 * What saving would add. Nothing is saved here. Every row of the file that isn't surely saved already,
 * under its own number or as the same trade, is saved: a doubtful one too, so that it stays in sight.
 */
export function previewImport(statement: ImportedStatement, trades: TaxTrade[], dividends: BookDividend[]): StatementPreview {
  const own = trades.filter((t) => t.broker === 'ibkr');
  const saved = new Map(own.map((t) => [unmarked(t.id), t]));
  // A saved row of the same number with another result is a second listing, not the same row again
  const differs = (t: TaxTrade) => {
    const old = saved.get(t.id);
    return !!old && fromFile(old) && old.realized !== null && t.realized !== null && Math.abs(old.realized - t.realized) > 0.02 && !own.some((o) => o.id === markedId(t.id));
  };
  const isSaved = (t: TaxTrade) => saved.has(t.id) && !differs(t);
  const given = statement.trades.map((t) => (differs(t) ? { ...t, id: markedId(t.id) } : t));
  // Rows saved under the same number are matched first, so that their twin isn't taken for them
  const rows = [...given].sort((a, b) => Number(isSaved(b)) - Number(isSaved(a)));
  // What is saved stands in for the connection, whatever it came from
  const held = countedTrades(own).map((t) => ({ ...t, id: `saved:${t.id}` }));
  const { copies, doubtful, others, unsure } = matchSources([...held, ...rows]);
  // A new row the book can't tell from a saved one is marked, so that it stays compared with it
  const asked = new Set(unsure.flatMap((p) => p.rows));
  const newTrades: TaxTrade[] = [];
  const standing: string[] = [];
  const completed: TaxTrade[] = [];
  const complete = (old: TaxTrade | undefined, t: TaxTrade) => {
    if (!old) return;
    const more = {
      ...(t.closes && !old.closes && old.realized === 0 && { closes: t.closes }),
      ...(t.how && !old.how && { how: t.how }),
      ...(t.option && !old.option && { option: t.option }),
    };
    if (Object.keys(more).length) completed.push({ ...old, ...more });
  };
  for (const t of rows) {
    const asNew = asked.has(t) || isMarked(t) ? markedId(t.id) : t.id;
    // Saved before under this number, marked or not
    const old = isSaved(t) ? saved.get(t.id) : own.find((o) => o.id === markedId(t.id));
    if (old) {
      complete(old, t);
      standing.push(old.id);
    } else if (copies.has(t) && !doubtful.has(t)) {
      const ids = (others.get(t) ?? []).map((o) => o.id.replace(/^saved:/, ''));
      standing.push(...ids);
      // The parts of an order can have closed and opened, which its one row doesn't tell apart
      if (ids.length === 1) complete(own.find((o) => o.id === ids[0]), t);
    } else {
      newTrades.push({ ...t, id: asNew });
      standing.push(asNew);
    }
  }

  const known = dividends.filter((d) => d.broker === 'ibkr');
  const ids = new Map(known.map((d) => [d.id, d]));
  // A line without an instrument number belongs to the saved payment of the same name and day
  const lines = statement.dividends.map((d) => {
    if (ids.has(d.id) || !d.holding.startsWith('ibkr:csv-')) return d;
    const same = known.filter((k) => k.paidOn === d.paidOn && k.currency === d.currency && (!k.country || !d.country || k.country === d.country) && !!k.name && k.name.toUpperCase() === d.name?.toUpperCase());
    return same.length === 1 ? { ...d, id: same[0].id, holding: same[0].holding } : d;
  });
  const fresh = lines.filter((d) => !ids.has(d.id));
  const match = matchDividends([...known, ...fresh]);
  const counts = new Set(match.counted.map((d) => d.id));
  // One taken for the connection's on the amount alone is saved, so that the owner can still be asked
  const doubted = new Set(match.unsure.map((d) => d.key.split(',')[0]));
  const corrections: StatementPreview['corrections'] = [];
  const confirmed: BookDividend[] = [];
  for (const d of lines) {
    const before = ids.get(d.id);
    if (!before) continue;
    const after = mergePayment(before, d, 'file');
    if (after.gross !== before.gross || after.withheld !== before.withheld || after.unsure !== before.unsure) corrections.push({ before, after });
    else if (JSON.stringify(after.rows) !== JSON.stringify(before.rows)) confirmed.push(d);
  }
  const corrected = new Set(corrections.map((c) => c.after.id));
  const newDividends = lines.filter((d) => (ids.has(d.id) ? corrected.has(d.id) : counts.has(d.id) || doubted.has(d.id)));
  // Each dividend of the file is saved under its own number, or is the connection's of the same day and amount
  for (const d of lines) {
    const as = ids.has(d.id) || newDividends.includes(d) ? d : known.find((k) => k.paidOn === d.paidOn && k.currency === d.currency && Math.abs(k.gross - d.gross) < 0.005);
    if (as) standing.push(as.id);
  }
  return {
    statement,
    newTrades,
    completed,
    tradesAlreadyThere: statement.trades.length - newTrades.length,
    newDividends,
    corrections,
    confirmed,
    dividendsAlreadyThere: statement.dividends.length - newDividends.length,
    standing: [...new Set(standing)],
  };
}
