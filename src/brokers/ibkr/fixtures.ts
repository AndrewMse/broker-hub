/** Invented Flex answers in the documented shape, for tests only. */
export const sent = (code = '900000001') =>
  `<FlexStatementResponse timestamp="x"><Status>Success</Status><ReferenceCode>${code}</ReferenceCode><url>https://elsewhere.invalid/x</url></FlexStatementResponse>`;

export const failed = (code: number) =>
  `<FlexStatementResponse><Status>Fail</Status><ErrorCode>${code}</ErrorCode><ErrorMessage>Invented message</ErrorMessage></FlexStatementResponse>`;

const lot = (more: string) => `<OpenPosition levelOfDetail="LOT" ${more} />`;

export const positions = [
  lot('conid="1" assetCategory="STK" symbol="ACME" isin="US0000000001" listingExchange="NASDAQ" currency="USD" position="6" markPrice="110" costBasisMoney="601" multiplier="1" openDateTime="20250310;101500"'),
  lot('conid="1" assetCategory="STK" symbol="ACME" isin="US0000000001" listingExchange="NASDAQ" currency="USD" position="4" markPrice="110" costBasisMoney="420" multiplier="1" openDateTime="20260105;093000"'),
  `<OpenPosition levelOfDetail="SUMMARY" conid="1" assetCategory="STK" symbol="ACME" currency="USD" position="10" markPrice="110" />`,
  lot('conid="2" assetCategory="OPT" symbol="ACME  270115P00090000" underlyingSymbol="ACME" underlyingListingExchange="NASDAQ" currency="USD" position="-2" markPrice="1.5" costBasisMoney="-599" multiplier="100" strike="90" expiry="20270115" putCall="P" openDateTime="20261201"'),
  lot('conid="3" assetCategory="STK" subCategory="ETF" symbol="WRLD" isin="IE0000000002" listingExchange="IBIS2" currency="EUR" position="5" markPrice="100" costBasisMoney="450" multiplier="1" openDateTime="2025-06-01"'),
  lot('conid="4" assetCategory="CFD" symbol="ACME" currency="USD" position="-3" markPrice="110" costBasisMoney="-345" multiplier="1" openDateTime="20261102"'),
  lot('conid="5" assetCategory="BOND" symbol="GOVT" isin="XS0000000003" currency="EUR" position="1000" markPrice="98" positionValue="980" costBasisMoney="990" multiplier="1"'),
  lot('conid="6" assetCategory="CASH" symbol="EUR.USD" currency="USD" position="100" markPrice="1.1"'),
];

export const cash = [
  '<CashReportCurrency currency="BASE_SUMMARY" endingCash="999999" />',
  '<CashReportCurrency currency="EUR" endingCash="1500.5" />',
  '<CashReportCurrency currency="USD" endingCash="-20" />',
  '<CashReportCurrency currency="GBP" endingCash="0" />',
];

export const trades = [
  '<Trade levelOfDetail="EXECUTION" tradeID="T1" conid="1" assetCategory="STK" symbol="ACME" isin="US0000000001" currency="USD" quantity="-2" buySell="SELL" tradePrice="115" tradeDate="20261110" dateTime="20261110;141500" ibCommission="-1.25" taxes="-0.05" fifoPnlRealized="28.7" />',
  '<Lot levelOfDetail="CLOSED_LOT" conid="1" assetCategory="STK" symbol="ACME" currency="USD" quantity="2" tradePrice="100" />',
  '<Order levelOfDetail="ORDER" conid="1" assetCategory="STK" symbol="ACME" currency="USD" quantity="-2" tradePrice="115" />',
  '<Trade levelOfDetail="EXECUTION" tradeID="T2" conid="6" assetCategory="CASH" symbol="EUR.USD" currency="USD" quantity="100" tradePrice="1.1" tradeDate="20261111" ibCommission="-2" />',
];

export const cashTransactions = [
  '<CashTransaction type="Dividends" conid="1" symbol="ACME" isin="US0000000001" currency="USD" amount="12" dateTime="20261015;202000" description="ACME(US0000000001) Cash Dividend USD 1.2 per Share (Ordinary Dividend)" />',
  '<CashTransaction type="Withholding Tax" conid="1" symbol="ACME" isin="US0000000001" currency="USD" amount="-1.2" dateTime="20261015;202000" description="ACME(US0000000001) Cash Dividend USD 1.2 per Share - US Tax" />',
  '<CashTransaction type="Deposits &amp; Withdrawals" currency="EUR" amount="500" dateTime="20261001" description="Deposit" />',
  '<CashTransaction type="Dividends" conid="1" symbol="ACME" isin="US0000000001" currency="USD" amount="50" dateTime="20261016" description="ACME(US0000000001) Return of Capital" />',
];

export interface Sections {
  OpenPositions?: string[] | null;
  CashReport?: string[] | null;
  Trades?: string[] | null;
  CashTransactions?: string[] | null;
}

export function statement(sections: Sections = {}, toDate = '20261230') {
  const all = { OpenPositions: positions, CashReport: cash, Trades: trades, CashTransactions: cashTransactions, ...sections };
  const body = Object.entries(all)
    .filter(([, rows]) => rows !== null)
    .map(([name, rows]) => (rows!.length ? `<${name}>${rows!.join('\n')}</${name}>` : `<${name} />`))
    .join('\n');
  return `<FlexQueryResponse queryName="q" type="AF"><FlexStatements count="1">
<FlexStatement accountId="U0000000" fromDate="20260101" toDate="${toDate}">
<AccountInformation name="Invented Person" accountId="U0000000" currency="EUR" />
${body}
</FlexStatement></FlexStatements></FlexQueryResponse>`;
}
