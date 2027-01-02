/** Market prices from Yahoo. Only stock and currency codes are ever sent. */

export type Problem = 'offline' | 'notFound' | 'busy' | 'unreadable' | 'notYet';
export type Result<T> = { ok: true; value: T } | { ok: false; problem: Problem };

export interface Listing {
  code: string;
  name: string;
  exchange: string;
  /** Null from `search`, which doesn't say. `quote` and `facts` fill it in. */
  timezone: string | null;
  /** Null from `search`. Pence and cents are already turned into pounds, rand and shekels. */
  currency: string | null;
  type: 'stock' | 'etf' | 'crypto' | 'index' | 'other';
  /** Company details when supplied by search. */
  sector?: string;
  industry?: string;
}

export interface Quote {
  price: number;
  /** ISO time of the price */
  at: string;
  previousClose: number | null;
  listing: Listing;
  /** Splits since the first of `closes` */
  splits?: { date: string; ratio: number }[];
  /** The last month's daily closes, oldest first, adjusted for splits */
  closes?: { date: string; close: number }[];
}

export interface StockFacts {
  listing: Listing;
  price: number;
  at: string;
  previousClose: number | null;
  low52w: number | null;
  high52w: number | null;
  average50d: number | null;
  average200d: number | null;
  /** Yearly swing of the price, as a fraction */
  volatility30d: number | null;
  volatility1y: number | null;
  biggestDay: { date: string; move: number } | null;
  /** Amounts are per share, in the listing's currency */
  dividendLast: { date: string; amount: number } | null;
  dividendYear: number | null;
  /** A guess from the usual rhythm, not an announced date */
  dividendNextGuess: string | null;
  /** `ratio` 10 means one share became ten */
  splits: { date: string; ratio: number }[];
  /** Daily closes, oldest first, already adjusted for splits. Days without a close are left out. */
  points: { date: string; close: number }[];
}

export interface Story {
  id: string;
  code: string;
  title: string;
  source: string;
  at: string;
  url: string;
}

export interface Prices {
  search(text: string): Promise<Result<Listing[]>>;
  quote(code: string): Promise<Result<Quote>>;
  facts(code: string): Promise<Result<StockFacts>>;
  /** The close of that day, or of the last day before it when the market was shut. */
  closeOn(code: string, date: string): Promise<Result<{ date: string; close: number }>>;
  rate(from: string, to: string): Promise<Result<{ rate: number; at: string }>>;
  leiFor(currency: string, year: number): Promise<Result<{ average: number; from: string; to: string }>>;
  /** Stocks whose stories couldn't be had are named in `failed`. When all of them fail, so does the answer. */
  news(codes: string[]): Promise<Result<{ stories: Story[]; failed: string[] }>>;
}
