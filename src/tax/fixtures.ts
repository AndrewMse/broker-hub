import type { BookAccount, BookDividend, BookHolding } from '../book/types.ts';
import { emptyInputs } from './inputs.ts';
import type { TaxTrade } from './trades.ts';
import type { YearData } from './year.ts';

/** Invented figures for the tax tests. */

let next = 0;
export const sale = (more: Partial<TaxTrade> = {}): TaxTrade => ({
  id: `t${++next}`, broker: 'ibkr', holding: 'ibkr:1', at: '2026-03-02T10:00:00', qty: -1, price: 100, fee: 0,
  currency: 'USD', realized: 100, country: 'US', form: 'share', ...more,
});

export const holding = (more: Partial<BookHolding> = {}): BookHolding => ({
  id: 'ibkr:1', broker: 'ibkr', code: 'AAA', isin: 'US0000000001', name: 'Invented', form: 'share', qty: 10,
  currency: 'USD', lots: [{ boughtOn: '2026-01-05', qty: 10, price: 100 }], moneyIn: null, option: null,
  stated: { price: 80, on: '2026-12-30' }, ...more,
});

/** A connected account's answers cover the year up to `asOf`, unless the test says otherwise */
export const account = (more: Partial<BookAccount> = {}): BookAccount => {
  const made: BookAccount = { broker: 'ibkr', source: 'connected', asOf: '2026-12-30', cash: [], holdings: [], ...more };
  if (made.source !== 'connected' || 'covered' in more) return made;
  const to = made.asOf.slice(0, 10);
  return { ...made, covered: [{ from: new Date(Date.parse(to) - 365 * 86_400_000).toISOString().slice(0, 10), to }] };
};

export const dividend = (more: Partial<BookDividend> = {}): BookDividend => ({
  id: `d${++next}`, broker: 'ibkr', holding: 'ibkr:1', paidOn: '2026-06-01', gross: 100, withheld: 10, currency: 'USD', country: 'US', ...more,
});

/** One leu for one dollar, so figures read as they are; nothing typed except "no other income". */
export const yearData = (more: Partial<YearData> = {}): YearData => ({
  year: 2026, rule: 'issuer', accounts: [account()], trades: [], dividends: [],
  inputs: { ...emptyInputs(), otherIncome: [{ year: 2026, amount: 0 }] },
  rate: () => 1, today: '2026-12-15', ...more,
});

/** An activity statement with invented figures */
export const file = `\uFEFFStatement,Header,Field Name,Field Value
Statement,Data,Title,Activity Statement
Statement,Data,Period,"January 1, 2026 - December 24, 2026"
Account Information,Header,Field Name,Field Value
Account Information,Data,Name,Invented Person
Account Information,Data,Account,U0000000
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
Trades,Data,Order,Stocks,USD,AAPL,"2026-03-02, 10:00:00",-10,200,201,"2,000",-1,-800,"1,199",0,C
Trades,Data,Trade,Stocks,USD,AAPL,"2026-03-02, 10:00:00",-10,200,201,"2,000",-1,-800,"1,199",0,C
Trades,Data,Order,Stocks,USD,AAPL,"2026-02-02, 10:00:00",10,80,81,-800,-1,801,0,0,O
Trades,SubTotal,,Stocks,USD,AAPL,,0,,,,-1,,"1,199",0,
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,,Proceeds,Comm in USD,,,MTM in USD,Code
Trades,Data,Order,Forex,USD,EUR.USD,"2026-03-02, 10:00:00",100,1.1,,-110,-2,,,0,
Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
Trades,Data,Order,Equity and Index Options,USD,AAPL 20MAR26 190 P,"2026-03-20, 16:20:00",1,0,0,0,0,-150,150,0,C;Ep
Financial Instrument Information,Header,Asset Category,Symbol,Description,Conid,Security ID,Underlying,Listing Exch,Multiplier,Type,Code
Financial Instrument Information,Data,Stocks,AAPL,APPLE INC,265598,US0378331005,AAPL,NASDAQ,1,COMMON,
Financial Instrument Information,Data,Equity and Index Options,AAPL 20MAR26 190 P,AAPL PUT,700001,,AAPL,CBOE,100,,
Dividends,Header,Currency,Date,Description,Amount
Dividends,Data,USD,2026-05-01,AAPL(US0378331005) Cash Dividend USD 0.25 per Share (Ordinary Dividend),25
Dividends,Data,USD,2026-05-02,AAPL(US0378331005) Return of Capital USD 0.10 per Share,10
Dividends,Data,Total,,,35
Withholding Tax,Header,Currency,Date,Description,Amount,Code
Withholding Tax,Data,USD,2026-05-01,AAPL(US0378331005) Cash Dividend USD 0.25 per Share - US Tax,-2.5,
`;
