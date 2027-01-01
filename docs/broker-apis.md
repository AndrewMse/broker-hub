# Broker APIs: what the public documents say

Researched 2026-12-31 from public documentation pages only. No request was sent to any
eToro or Interactive Brokers service, and no real key or account was used. "Unknown"
means the pages read don't say. Check the field names against a real answer before
relying on them.

## eToro

Sources: [full documentation text](https://api-portal.etoro.com/llms-full.txt),
[page index](https://api-portal.etoro.com/llms.txt),
[OpenAPI file](https://api-portal.etoro.com/api-reference/openapi.json),
[authentication](https://api-portal.etoro.com/core/getting-started/authentication),
[rate limits](https://api-portal.etoro.com/core/getting-started/rate-limits).

Server: `https://public-api.etoro.com`.

### Keys

Every request needs `x-request-id` (a new UUID), `x-api-key` and `x-user-key`.

- **User key:** eToro website, Settings > Trading > API Key Management > Create New Key.
  Choose a name, environment **Real**, permission **Read**, optionally an expiry date and
  an IP allow list, then confirm with the code sent to the phone and copy the key.
- **Public API key (`x-api-key`):** described only as identifying the application.
  **Where a person gets it is unknown.** The authentication page explains the user key
  only. `Credentials.publicKey` may therefore need to stay optional, and the setup screen
  should be checked against the real eToro settings page by the owner.
- Never ask for a **Write** key. The app has no use for it.

### Holdings, copies and cash

`GET /api/v1/trading/info/real/pnl` (holdings with profit and current rate) or
`GET /api/v1/trading/info/portfolio` (without). See
[calculate profit/loss](https://api-portal.etoro.com/core/guides/calculate-profit-loss)
and [calculate equity](https://api-portal.etoro.com/core/guides/calculate-equity).
These portfolio reads share 60 requests per 60 seconds.

Everything is under `clientPortfolio`:

| Field | Meaning |
|---|---|
| `positions[]` | Holdings opened by the person |
| `mirrors[]` | Copied portfolios |
| `credit` | Cash in USD, before waiting orders are taken off |
| `bonusCredit`, `accountCurrencyId` | Bonus money; 1 = USD |
| `orders[]`, `ordersForOpen[]` | Waiting orders, with `amount` |

Each position: `positionID`, `instrumentID`, `openDateTime`, `openRate` (instrument's
currency), `openConversionRate`, `units`, `initialUnits`, `amount` (USD put in, including
extra margin), `initialAmountInDollars`, `leverage`, `isBuy`, `settlementTypeID`,
`mirrorID` (0 = not a copy), `parentPositionID`, `totalFees` (USD), `totalExternalFees`,
`totalExternalTaxes`, `lotCount`, `isPartiallyAltered`.

The `pnl` read adds `unrealizedPnL`: `pnL`, `closeRate`, `closeConversionRate`,
`exposureInAccountCurrency`, `exposureInAssetCurrency`, `marginInAccountCurrency`,
`assetCurrencyId`, `pnlAssetCurrency`, `timestamp`.

Each copied portfolio: `mirrorID`, `parentCID`, `parentUsername`, `initialInvestment`,
`depositSummary`, `withdrawalSummary`, `availableAmount` (cash inside the copy),
`closedPositionsNetProfit`, `startedCopyDate`, `isPaused`, `mirrorStatusID` (0 active,
1 paused, 2 closing, 3 aligning), `positions[]` (same shape as above).

eToro's own formulas:

- Available cash = `credit` − `ordersForOpen` amounts with `mirrorID` 0 − `orders` amounts.
- Equity = available cash + total invested + unrealized profit, where profit includes
  each copy's `closedPositionsNetProfit`, and each copy adds
  `availableAmount − closedPositionsNetProfit` to total invested. The guide says equity
  covers the USD balance only.

The guide's code samples read `credits`, `positions` and `mirrors` without the
`clientPortfolio` wrapper, while the OpenAPI file has `credit` inside it. Confirm with a
real answer.

### CFDs, leverage and direction

- `settlementTypeID`: 0 CFD, 1 real asset, 2 swap, 3 crypto margin trade, 4 future.
  `isSettled` is marked obsolete.
- `leverage` above 1 is borrowed exposure. `isBuy` false means the position gains when
  the price falls.

### Closed trades

`GET /api/v1/trading/info/trade/history?minDate=…&page=…&pageSize=…`. `minDate` is
required and may be less than one year back. Fields: `positionId`, `instrumentId`,
`isBuy`, `leverage`, `units`, `openRate`, `openTimestamp`, `closeRate`, `closeTimestamp`,
`netProfit`, `investment`, `initialInvestment`, `fees`, `socialTradeId`,
`parentPositionId`. **The currency of the money fields is not stated.** History older than
a year: unknown.

### Dividends and tax withheld

**No dividend list was found.** Position `totalFees` is "overnight fees and dividends"
together (negative means money returned), so the two can't be separated from it. The
[cash account transactions](https://api-portal.etoro.com/api-reference/cash-accounts/list-cash-account-transactions-paginated)
read has no dividend type and covers the separate eToro cash account. Tax withheld on
dividends: unknown. For tax work, plan on the owner typing in or importing eToro's
account statement, and show the amount as unknown until then.

### Turning instrument ids into names

1. `GET /api/v1/market-data/instruments?instrumentIds=…`
   ([page](https://api-portal.etoro.com/api-reference/market-data/get-instrument-display-data)):
   `instrumentID`, `instrumentDisplayName`, `symbolFull`, `exchangeID`,
   `instrumentTypeID`, `priceSource`. 120 requests per 60 seconds, shared.
2. `GET /api/v1/market-data/exchanges`: `exchangeID` → `exchangeDescription`.
3. `GET /api/v1/market-data/instrument-types`: `instrumentTypeID` →
   `instrumentTypeDescription`.
4. **Currency:** not in the display data. `assetCurrency` (ISO code) is in
   `GET /api/v2/trading/info/instrument-breakdown`, which also needs a `CID` header
   (`realCid` from `GET /api/v1/me`). It returns manual holdings by default; copies need
   `mirrorLevel=Details`. The `pnl` read only gives a numeric `assetCurrencyId`, with no
   documented table of codes.
5. **ISIN: unknown.** No field of that name appears in the OpenAPI file. Matching an
   eToro holding to the same company elsewhere has to use symbol and exchange.

`/api/v1/me` also returns name and date of birth. Read only `realCid` and keep nothing else.

## Interactive Brokers Flex Web Service, version 3

Sources: [setup and requests](https://www.ibkrguides.com/clientportal/performanceandstatements/flex3.htm),
[error codes](https://www.ibkrguides.com/clientportal/flex3.htm),
[Activity Flex reference](https://ibkrguides.com/reportingreference/reportguide/activity%20flex%20query%20reference.htm).
XML names marked *(third party)* come from the community parser
[ib-flex](https://docs.rs/crate/ib-flex/0.2.3/source/src/types/activity.rs), not from IBKR.

### Two requests

Base: `https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/`.
A `User-Agent` header is required (documented as technology and version).

1. `SendRequest?t=TOKEN&q=QUERY_ID&v=3`. Optional: `p=` (a period) or `fd=` and `td=`
   (yyyymmdd), up to 365 days. Answer: `<FlexStatementResponse>` with `<Status>`,
   `<ReferenceCode>` and `<url>`; on failure `<Status>Fail</Status>`, `<ErrorCode>` and
   `<ErrorMessage>`.
2. `GetStatement?t=TOKEN&q=REFERENCE_CODE&v=3`. Answer: the statement, or the same
   failure shape.

Limit: one request per second and 10 per minute for each token. How long to wait before
step 2 is unknown; retry on 1019.

The token is part of the address, so never log or show a request address.

### Token and query

- Performance & Reports > Flex Queries > Flex Web Service Configuration: tick the status
  box, Save, then Generate New Token.
- A token lasts 6 hours unless "Should Expire After" is changed. **The other choices,
  including the longest, are not stated.** A new token cancels the old one.
- "Valid For IP Address" must be left empty: a phone's address changes.
- The Query ID is created with the Activity Flex Query. Where the screen shows it is not
  stated. The full list of period choices is unknown.

### What to tick

Create an **Activity** Flex Query with these sections. Selecting every field of each is
the safe choice.

| Need | Section (page) | Tick | Fields (IBKR labels) |
|---|---|---|---|
| Open holdings with lots | [Open Positions](https://ibkrguides.com/reportingreference/reportguide/open%20positionsfq.htm) | Level of detail: **Lot** | Symbol, ISIN, Asset Class, Quantity, Multiplier, Mark Price, Position Value, Cost Basis Money, Open Price, Open Date Time, Currency, FX Rate to Base |
| Cash per currency | [Cash Report](https://ibkrguides.com/reportingreference/reportguide/cash%20reportfq.htm) | — | Currency, Starting Cash, Ending Cash, Dividends, Withholding Tax, Deposits, Withdrawals |
| Trades | [Trades](https://ibkrguides.com/reportingreference/reportguide/tradesfq.htm) | **Executions** and **Closed Lots** | Symbol, ISIN, Asset Class, Buy/Sell, Open/Close Indicator, Quantity, Trade Price, Trade Date, Open Date Time, Proceeds, Cost Basis, Realized PNL, IB Commission, Taxes, Currency, FX Rate to Base, Strike, Expiry, Put/Call, Multiplier |
| Dividends and tax withheld | [Cash Transactions](https://ibkrguides.com/reportingreference/reportguide/cash%20transactionsfq.htm) | The dividend and withholding types (choices not named on the page) | Type, Amount, Date/Time, Symbol, ISIN, Currency, FX Rate to Base |
| Dividends not yet paid | [Open Dividend Accruals](https://ibkrguides.com/reportingreference/reportguide/open%20dividend%20accrualsfq.htm) | — | Symbol, ISIN, Ex Date, Pay Date, Quantity, Gross Rate, Gross Amount, Tax, Net Amount |
| ISINs and option terms | [Financial Instrument Information](https://ibkrguides.com/reportingreference/reportguide/financialinstrumentinformationfq.htm) | — | Symbol, ISIN, Conid, Listing Exchange, Asset Class, Multiplier, Strike, Expiry, Type, Underlying Symbol |
| Base currency | [Account Information](https://ibkrguides.com/reportingreference/reportguide/account%20information%20activity%20flex.htm) | — | Currency (don't tick the name or address fields) |
| Rates | [Currency Conversion Rate](https://ibkrguides.com/reportingreference/reportguide/currency%20conversion%20ratefq.htm) | — | Date/Time, From Currency, To Currency, Rate |

### XML names *(third party)*

- Containers inside `FlexStatement`: `OpenPositions`, `Trades`, `CashTransactions`,
  `CashReport`, `SecuritiesInfo`, `OpenDividendAccruals`, `ChangeInDividendAccruals`,
  `ConversionRates`, `AccountInformation`. Values are attributes.
- Open position: `position` (quantity), `markPrice`, `positionValue`, `costBasisPrice`,
  `costBasisMoney`, `openDateTime`, `currency`, `fxRateToBase`, `isin`, `symbol`,
  `assetCategory`, `multiplier`, `strike`, `expiry`, `putCall`, `levelOfDetail`
  (`SUMMARY` or `LOT`), `reportDate`, `listingExchange`, `side`.
- Trade: `quantity`, `tradePrice`, `proceeds`, `cost`, `tradeDate`, `openDateTime`,
  `ibCommission`, `taxes`, `levelOfDetail` (`EXECUTION`, `CLOSED_LOT`, …).
- Cash transaction: `type`, `amount`, `currency`, `fxRateToBase`, `dateTime`,
  `settleDate`, `exDate`, `symbol`, `isin`. Types include `Dividends`,
  `Payment In Lieu Of Dividends`, `Withholding Tax`, `Deposits & Withdrawals`.
- Asset categories include `STK`, `OPT`, `CFD`, `FUND`, `BOND`, `CASH`, `CRYPTO`.
- `putCall` is `P` or `C`.
- **Unknown:** attribute names inside `CashReport`, `SecuritiesInfo`, the accrual
  sections, `ConversionRates` and `AccountInformation`; the date formats (the query has
  its own date setting, so parse defensively).

Lot rows and summary rows can both be present. Read one level only, or quantities double.

### Error codes

| Code | Meaning | What the app can do |
|---|---|---|
| 1001, 1004–1009, 1019, 1021 | Not ready or busy, try again shortly | Retry, a few times |
| 1003 | Statement not available | Report it |
| 1010 | Old-style Flex Query | Ask for an Activity Flex Query |
| 1011 | Service account inactive | Turn Flex Web Service on |
| 1012 | Token expired | Ask for a new token |
| 1013 | IP restriction | Clear the IP address on the token |
| 1014 | Query invalid | Check the Query ID |
| 1015 | Token invalid | Check the token |
| 1016 | Account invalid | Report it |
| 1017 | Reference code invalid | Start again from step 1 |
| 1018 | Too many requests | Wait |
| 1020 | Request could not be validated | Report it |

1002 is not in the table.

## Reading XML on iPhone

No XML reader ships with React Native or Expo: there is no `DOMParser`, and React Native
only declares a type for `XMLHttpRequest.responseXML`. A native reader would need our own
native code, which Expo Go can't load. Packages such as `@xmldom/xmldom` appear in
`node_modules` only because build tools use them; the app must not import them.

**Recommendation:** a small reader of our own in `src/brokers/`, pure TypeScript and
tested with `node --test`. Flex statements need little: element names, attributes, the
short text in the request answers, the five named entities and numeric ones. It should
refuse a file with a `DOCTYPE` and report a broken or cut-off file as a failure, never as
fewer holdings. If it grows past that, the alternative is the `fast-xml-parser` package
(plain JavaScript), which would need approval. Nothing was installed.
