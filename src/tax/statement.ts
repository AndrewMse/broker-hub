import type { TaxKind } from '../api/types.ts';
import type { BookDividend } from '../book/types.ts';
import { fromFile, isMarked, markedId, matchSources, unmarked } from '../book/cancelled.ts';
import { majorCurrency, unitsPerMajor } from '../prices/parse.ts';
import { matchDividends } from './year.ts';
import { countedTrades, type TaxTrade } from './trades.ts';

/**
 * An Interactive Brokers activity statement (CSV, English) into the book's trades and dividends, as
 * `readStatement` in Tradeo reads it. Only these sections are looked at: the period, trades, instrument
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

const wanted = new Set(['Statement', 'Trades', 'Financial Instrument Information', 'Dividends', 'Withholding Tax']);
const totals = new Set(['SubTotal', 'Total', 'Notes']);
const rowKinds = new Set(['Order', 'Trade', 'ClosedLot', 'Execution', 'SymbolSummary', 'AssetSummary', 'Lot', 'WashSale']);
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
    else if (!totals.has(type) && section !== 'Statement' && cells.some((c) => /^\d{4}-\d{2}-\d{2}\b/.test(c))) garbled++;
  }
  if (!sections.Statement || !(sections.Trades || sections.Dividends || sections['Financial Instrument Information'])) {
    throw new StatementError('This doesn’t look like an Interactive Brokers activity statement. Export it as CSV, in English.');
  }
  const period = sections.Statement.find((r) => r['Field Name'] === 'Period')?.['Field Value'] ?? '';
  const [start, end] = period.split(' - ');
  const from = periodDay(start);
  const to = periodDay(end ?? start);
  if (!from || !to) throw new StatementError('The statement doesn’t say which dates it covers.');

  const info: Record<string, { id: string; country: string | null; kind: TaxKind | null; underlying: string; name: string }> = {};
  for (const r of sections['Financial Instrument Information'] ?? []) {
    const category = r['Asset Category'] ?? '';
    const kind: TaxKind | null = /option/i.test(category) ? 'option' : /cfd/i.test(category) ? 'cfd' : /crypto/i.test(category) ? 'crypto' : /stock/i.test(category) ? (/ETF|FUND/i.test(r.Type ?? '') ? 'fund' : 'share') : null;
    for (const name of (r.Symbol ?? '').split(',').map((s) => s.trim())) {
      if (name) info[name] = { id: (r.Conid ?? '').trim(), country: isinCountry(r['Security ID']), kind, underlying: r.Underlying ?? '', name: r.Description || name };
    }
  }
  const countryOf = (symbol: string) => info[symbol]?.country ?? info[info[symbol]?.underlying]?.country ?? info[symbol.split(' ')[0]]?.country ?? null;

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
    const conid = info[symbol]?.id;
    if (!at || !qty || price === null || !conid || !/^[A-Za-z]{3}$/.test(raw)) {
      out.skipped.unreadable++;
      continue;
    }
    const units = unitsPerMajor(raw);
    const commission = number(r['Comm/Fee']);
    const realized = number(r['Realized P/L']);
    const holding = `ibkr:${conid}`;
    const kind = info[symbol].kind;
    const key = `csv:${conid}:${at[1]}T${at[2] ?? '00:00:00'}:${qty}:${price}`;
    const n = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key, n);
    out.trades.push({
      // The code "Ca" marks a line that takes an earlier trade back
      id: `${key}:${n}${/(^|;)\s*Ca\s*(;|$)/.test(r.Code ?? '') ? ':cancel' : ''}`,
      broker: 'ibkr',
      holding,
      form: kind === 'fund' ? 'etf' : kind,
      at: at[2] ? `${at[1]}T${at[2]}` : at[1],
      qty,
      price: price / units,
      fee: commission === null ? null : round(0 - commission / units),
      currency: majorCurrency(raw),
      realized: realized === null ? null : realized / units,
      country: countryOf(symbol),
      name: info[symbol].name,
    });
    if (!seenHoldings.has(holding)) {
      seenHoldings.add(holding);
      out.instruments.push({ holding, kind: info[symbol].kind, name: info[symbol].name });
    }
  }

  // Rows read "KO(US1912161007) Cash Dividend USD 0.51 per Share (Ordinary Dividend)", tax ones end "- US Tax"
  const found = new Map<string, BookDividend>();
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
      const key = info[m[1]]?.id || `csv-${m[1]}`;
      const id = `div:${key}:${r.Date}:${currency}`;
      const line = found.get(id) ?? { id, broker: 'ibkr' as const, holding: `ibkr:${key}`, paidOn: r.Date, gross: 0, withheld: 0, currency, country: isinCountry(m[2]), name: info[m[1]]?.name ?? m[1] };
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
  /** Already saved, from the connection or an earlier statement */
  tradesAlreadyThere: number;
  newDividends: BookDividend[];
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
  for (const t of rows) {
    const asNew = asked.has(t) || isMarked(t) ? markedId(t.id) : t.id;
    // Saved before under this number, marked or not
    const old = isSaved(t) ? saved.get(t.id) : own.find((o) => o.id === markedId(t.id));
    if (old) standing.push(old.id);
    else if (copies.has(t) && !doubtful.has(t)) standing.push(...(others.get(t) ?? []).map((o) => o.id.replace(/^saved:/, '')));
    else {
      newTrades.push({ ...t, id: asNew });
      standing.push(asNew);
    }
  }

  const known = dividends.filter((d) => d.broker === 'ibkr');
  const ids = new Set(known.map((d) => d.id));
  const fresh = statement.dividends.filter((d) => !ids.has(d.id));
  const match = matchDividends([...known, ...fresh]);
  const counts = new Set(match.counted.map((d) => d.id));
  // One taken for the connection's on the amount alone is saved, so that the owner can still be asked
  const doubted = new Set(match.unsure.map((d) => d.key.split(',')[0]));
  const newDividends = fresh.filter((d) => counts.has(d.id) || doubted.has(d.id));
  // Each dividend of the file is saved under its own number, or is the connection's of the same day and amount
  for (const d of statement.dividends) {
    const as = ids.has(d.id) || newDividends.includes(d) ? d : known.find((k) => k.paidOn === d.paidOn && k.currency === d.currency && Math.abs(k.gross - d.gross) < 0.005);
    if (as) standing.push(as.id);
  }
  return {
    statement,
    newTrades,
    tradesAlreadyThere: statement.trades.length - newTrades.length,
    newDividends,
    dividendsAlreadyThere: statement.dividends.length - newDividends.length,
    standing: [...new Set(standing)],
  };
}
