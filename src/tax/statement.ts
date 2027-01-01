import type { TaxKind } from '../api/types.ts';
import type { BookDividend } from '../book/types.ts';
import { matchSources } from '../book/cancelled.ts';
import { majorCurrency, unitsPerMajor } from '../prices/parse.ts';
import { countedDividends } from './year.ts';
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
const isinCountry = (isin: string | undefined) => (isin && /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) && !isin.startsWith('XS') ? isin.slice(0, 2) : null);
const round = (x: number) => Math.round(x * 1e8) / 1e8;

export function readActivityStatement(text: string): ImportedStatement {
  if (text.length > maxStatementBytes) throw new StatementError('That file is too large for a statement.');
  const sections: Record<string, Record<string, string>[]> = {};
  const heads: Record<string, string[]> = {};
  for (const [section, type, ...cells] of parseCsv(text.replace(/^\uFEFF/, ''))) {
    if (!wanted.has(section)) continue;
    if (type === 'Header') heads[section] = cells;
    else if (type === 'Data' && heads[section]) (sections[section] ||= []).push(Object.fromEntries(heads[section].map((h, i) => [h, cells[i]])));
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

  const out: ImportedStatement = { from, to, trades: [], dividends: [], instruments: [], skipped: { forex: 0, unreadable: 0, otherPayments: 0 } };
  const seenHoldings = new Set<string>();
  const occurrences = new Map<string, number>();

  const rows = sections.Trades ?? [];
  // "Order" rows add up their "Trade" rows; counting both would double it
  const level = rows.some((r) => r.DataDiscriminator === 'Order') ? 'Order' : 'Trade';
  for (const r of rows) {
    if (r.DataDiscriminator !== level) continue;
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
}

/**
 * What saving would add. Nothing is saved here. Every row of the file that isn't surely saved already,
 * under its own number or as the same trade, is saved: a doubtful one too, so that it stays in sight.
 */
export function previewImport(statement: ImportedStatement, trades: TaxTrade[], dividends: BookDividend[]): StatementPreview {
  const own = trades.filter((t) => t.broker === 'ibkr');
  const saved = new Set(own.map((t) => t.id));
  // Rows saved under the same number are matched first, so that their twin isn't taken for them
  const rows = [...statement.trades].sort((a, b) => Number(saved.has(b.id)) - Number(saved.has(a.id)));
  // What is saved stands in for the connection, whatever it came from
  const held = countedTrades(own).map((t) => ({ ...t, id: `saved:${t.id}` }));
  const { copies, unsure } = matchSources([...held, ...rows]);
  const doubtful = (t: TaxTrade) => unsure.some((u) => u.holding === t.holding && u.on === t.at.slice(0, 10));
  const newTrades = statement.trades.filter((t) => !saved.has(t.id) && (!copies.has(t) || doubtful(t)));

  const known = dividends.filter((d) => d.broker === 'ibkr');
  const ids = new Set(known.map((d) => d.id));
  const fresh = statement.dividends.filter((d) => !ids.has(d.id));
  const counts = new Set(countedDividends([...known, ...fresh]).map((d) => d.id));
  const newDividends = fresh.filter((d) => counts.has(d.id));
  return {
    statement,
    newTrades,
    tradesAlreadyThere: statement.trades.length - newTrades.length,
    newDividends,
    dividendsAlreadyThere: statement.dividends.length - newDividends.length,
  };
}
