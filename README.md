<div align="center">

# Broker Hub

**All your brokers, one portfolio.**
See what you hold across Interactive Brokers, eToro and XTB, how exposed you really are,
and which broker lets you trade each market, and in what form.

![Expo SDK 57](https://img.shields.io/badge/Expo-SDK%2057-000020?logo=expo&logoColor=white)
![React Native 0.86](https://img.shields.io/badge/React%20Native-0.86-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Platforms](https://img.shields.io/badge/iOS%20%C2%B7%20Android%20%C2%B7%20Web-6C7FF2)

<img src="docs/hero.png" alt="Broker Hub screens: Exposure, Options, Portfolio, Markets and Trade preview" width="100%">

</div>

> [!NOTE]
> Read-only with a trade **preview**. No orders are ever sent to a broker. Without an account the whole app shows sample data, labelled as such. Adding your first account switches every screen to your own data, and the two are never mixed.

## Why

Brokers don't offer the same things. eToro gives you fractional shares and CFDs, while IBKR gives you options, futures and bonds. The same S&P 500 exposure can be a CFD at one broker and an ETF, future or option at the other. Broker Hub normalizes them into one model:

- **One merged position per instrument.** Apple held at both brokers is one row, with the per-broker split a tap away.
- **Forms are information.** Every holding and market is tagged `Share`, `ETF`, `CFD`, `Future`, `Option` or `Crypto`, so you always know whether you own the thing or a contract on it.
- **One display currency.** eToro reports in USD and IBKR in EUR. Everything converts to the currency you pick.

## Your own accounts

| Broker | How its data gets in |
|---|---|
| **Interactive Brokers** | Read-only reports (Flex Web Service). The app lists what to tick when you create the report and its token. |
| **eToro** | Read-only key with the Read permission. |
| **XTB** | Typed in. XTB closed its connection service in 2025. |

- Interactive Brokers and eToro are listed as foreign brokers, XTB as a local one, each with its own subtotal.
- Keys are kept in the phone's Keychain and never leave it, except to the broker itself. Holdings are kept in a database on the phone. Nothing goes through another server. Prices come from Yahoo, which only sees stock and currency codes.
- A holding without a price stays listed and is left out of the total, and the total says so. Every broker shows the date of its data.
- A typed account can hold shares, funds, crypto and cash, also cash you owe. Options and short positions that came from a broker can be removed by hand, but not edited.
- After a share split the app asks before it changes a typed holding, and remembers your answer.
- eToro's closed trades are read up to 10,000 back. With more than that, or if eToro stops answering, the app says that trades are missing.
- A copy of your data is saved on the phone every day, without keys. You can also save one elsewhere, or restore one, in Settings.

The market list, the calendar and the trade preview still work only with the sample data, and say so.

## Practice trading

Buy and sell with $100,000 of practice money, from Overview or a stock's page. It never touches a broker and is never counted in your portfolio or tax.

- US shares and funds, and puts and calls on them, in dollars. Each order costs $1. Prices are delayed, option prices are estimates, and practice shares get no dividends.
- An order can wait for your price. Waiting orders are checked only while the app is open.
- A sold put sets its money aside, and a sold call needs the shares. Expiries are settled at that day's closing price, also after the app was closed for weeks. If the exchange was closed that day, the session before counts. If the price never arrives, you can settle by hand once two later sessions have prices, or after a week without any.
- Nothing trades on a price from before the latest session. A stock that stopped trading can be closed by hand at its last price after 30 days. One priced under $0.0001 can be closed by hand at nothing.
- Roll a sold option in one step. If only the buy back goes through, the app says so and lets you carry on.
- Safety limits you can change, a pause, a journal with your reasons (also for your real sales), a history download, and a fresh start.

## Tax

Estimates for Interactive Brokers and eToro accounts of someone taxed in Romania. **XTB isn't included**, in the tax or in CASS, and the screens say so.

- Results are worked out from your trades and dividends, in lei at the year's average rate. You can type in a rate, old losses, other income, and any dividend the broker didn't report.
- Interactive Brokers reports reach back a year. Older statements can be added from a file, so that the price you first paid is known. Only the dates a report or file really holds count as covered. A file counts only while the trades it brought are still saved.
- A year counts as covered only with the last days of the December before it (from about the 30th), because those sales can settle in January. A statement for a year without trades can be added too.
- The average price is used only when every day since the first purchase is covered and the broker's own results follow from the trades. Otherwise, for example after some splits, the broker's result is used, and the screen says so.
- eToro needs every day of the year covered, weekends included, because coins trade then too.
- When a gain isn't sure, CASS and what is left of older losses show as not known if it could change them.
- A short sale opened at several prices uses the broker's result and is marked as not final when the average price gives another one.
- A closed CFD uses the broker's own result and counts as final. eToro gives that result in dollars, so a CFD priced in another currency is listed as left out for now.
- CASS counts dividends after the tax already withheld.
- Losses from before 2024 can be used for 7 years and later ones for 5, together up to 70% of a year's gain.
- An old loss that passes through a year missing from the rules table, such as 2024, shows as not known if that year had a gain, until you type in what was left.
- Real shares and coins closed at eToro are always marked as not final, because its history lists closed positions and not every purchase.
- Adding a statement again fills in details that were missing from trades already saved.
- The money from an assigned option counts with its shares. A later correction of dividend tax changes the saved dividend.
- If a file and the connection list a trade that might be the same one, the app asks you: same trade, or two.
- An old loss is carried forward only when every year in between is covered in full, or when you type in what was left.
- Anything the app can't work out is listed as left out, never counted as 0.
- Rates and CASS steps are in a table by year in `src/tax/rules.ts`. Most come from news articles; how long losses last and how dividends count for CASS come from the tax code. A year missing from the table shows as not known yet.

## Features

| | |
|---|---|
| **Portfolio** | Total value across brokers, a bar-field price chart you can scrub, the broker split, and merged positions. |
| **Exposure** | Delta-adjusted stock exposure. ETFs and index CFDs are looked through to their constituents and beta-weighted to the S&P 500. Concentration limits (15% per stock, 50% per sector) flag when you're over. |
| **Options** | Covered calls and cash-secured puts are paired with the shares or cash backing them. Includes Black-Scholes Greeks and assignment-risk flags (ITM near expiry, earnings or ex-dividend before expiry). |
| **Income & wheel** | For your own accounts: what closed options made by month and by stock, what your shares cost after that income, and each stock's story from sold put to shares to sold call. Read from Interactive Brokers trades; a month the history doesn't reach shows as unknown. The sample shows twelve months of premium income net of buybacks and commissions, and wheel cycles rebuilt from trade history (put → assigned → covered call → called away). |
| **Find** | Compares the prices you could agree on when selling a put or a call, what each pays, and what happens at each share price, including moving a sold option to a later date. Option prices are estimates from how much the stock moves, not quotes: you can type in your broker's price. |
| **What if** | What everything, or one stock, would be worth after a fall or a rise, and which sold options would then be past their price. |
| **Worth a look** | On Overview: options close to their price or about to expire, old data, and tax dates. It never says what to buy or sell. |
| **Markets** | Indexes, stocks, ETFs, crypto, forex, commodities and bonds, each showing the forms every broker offers it in. |
| **Trade preview** | Buy/sell sheet that compares every route (broker × form) by fee and spread, preselects the cheapest usable one, and explains why the others can't be quoted. |
| **Calendar** | Earnings and ex-dividend dates for what you hold, the short options still open on each date, and projected dividends net of withholding. |
| **Watchlist** | Stocks you follow, in the Markets tab, with the latest price. Search by name or code. |
| **Stock page** | Price, chart, the year's highest and lowest, how much it swings, dividends, what you hold of it, its news and your alerts. |
| **News** | Headlines for the stocks you hold and follow, from Yahoo. A story opens in the browser. |
| **Price alerts** | Told once when a stock reaches your price, or the strike of an option you sold. Prices are checked only while the app is open. A split cancels the alert, since the old price no longer compares. |
| **Tax (Romania)** | An estimate per year and country: gains, losses carried forward, dividend tax after what was withheld abroad, and how close you are to each CASS step. A helper lists the figures for the yearly declaration (Declarația Unică). See [Tax](#tax). |
| **Close a loss** | What selling a losing holding before the year ends would do to this year's tax. Only sales that lower your tax or CASS are listed. Nothing is sold. |
| **Reminders** | Local notifications for assignment risk, expiries, and earnings or ex-dividend dates on open options. No server needed. |
| **App lock** | Off by default. Asks for Face ID, Touch ID or the phone's passcode when the app opens and after more than a minute away. See [App lock](#app-lock). |

## App lock

Turn it on in Settings. Turning it on or off needs the same check.

- It locks when the app starts and after more than a minute in the background. A link opened while locked shows its screen after unlocking.
- On iPhone only, the app switcher shows a blank screen with the app's name, with the lock on or off. On Android the switcher can still show your figures.
- If the saved choice can't be read, the app locks, and saves the lock as on again once you're in.
- The web version has no lock.
- If the phone's passcode is removed afterwards, the app stays locked until a passcode is set again. Nothing is deleted.
- The choice stays on the phone and isn't part of a copy.
- Expo Go can't use Face ID, so on an iPhone with Face ID it asks for the passcode. A development build is needed to use Face ID.

## Screenshots

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/overview.png" width="250" alt="Portfolio overview"><br><sub><b>Portfolio</b></sub></td>
    <td align="center"><img src="docs/screenshots/exposure.png" width="250" alt="Exposure"><br><sub><b>Exposure</b></sub></td>
    <td align="center"><img src="docs/screenshots/options.png" width="250" alt="Options positions"><br><sub><b>Options</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/markets.png" width="250" alt="Markets"><br><sub><b>Markets</b></sub></td>
    <td align="center"><img src="docs/screenshots/instrument.png" width="250" alt="Instrument detail"><br><sub><b>Instrument</b></sub></td>
    <td align="center"><img src="docs/screenshots/trade.png" width="250" alt="Trade preview"><br><sub><b>Trade preview</b></sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/brokers.png" width="250" alt="Brokers"><br><sub><b>Brokers</b></sub></td>
    <td align="center"><img src="docs/screenshots/calendar.png" width="250" alt="Calendar"><br><sub><b>Calendar</b></sub></td>
    <td align="center"><img src="docs/screenshots/tax.png" width="250" alt="Tax"><br><sub><b>Tax</b></sub></td>
  </tr>
</table>

## Getting started

```bash
npm install
npx expo start        # scan the QR code with Expo Go, or press i / a / w
npx expo start --ios  # needs Xcode + an iOS simulator
```

Checks: `npm run typecheck`, `npm run lint` and `npm test`.

To try the screens with made-up accounts, start with `EXPO_PUBLIC_STANDINS=1` (development only).

> Local notifications work in Expo Go on iOS. Android needs a development build (Expo Go dropped notifications in SDK 53), and on web they're a no-op.

## How it works

```mermaid
flowchart LR
  subgraph App
    S[Screens<br><code>src/app</code>] --> Q[TanStack Query hooks<br><code>api/queries.ts</code>]
    Q --> C[API client<br><code>api/client.ts</code>]
  end
  C -->|your accounts| B[Saved accounts<br><code>src/book</code>]
  B --> R[Interactive Brokers · eToro<br><code>src/brokers</code>]
  B --> Y[Yahoo prices<br><code>src/prices</code>]
  C -->|no account yet| M[Sample data<br><code>mock-server/server.ts</code>]
  M --> E[eToro adapter]
  M --> I[IBKR adapter]
  M --> X[Exposure · Options · Wheel<br>Dividends · Tax]
```

`api/client.ts` decides between your accounts and the sample, for the whole app at once.

In the sample, each broker adapter maps raw, broker-shaped payloads (positions, instruments, fee schedules) to canonical instrument ids and a `Form`. The aggregation layer merges them by instrument, converts currencies and derives exposure, option pairing, income and tax.

The sample's "today" is fixed at 2026-09-25 so days-to-expiry stay stable, and price history is a seeded random walk.

## Project structure

```
src/
  app/                    Expo Router routes
    (tabs)/               Overview (index), Exposure, Options, Markets, News, Brokers
    instrument/[id].tsx   Instrument detail (sample data)
    stock/[code].tsx      Stock page
    calendar.tsx          Earnings, ex-dividend and projected dividends
    practice/             Practice trading: account, orders, rolls, journal, limits
    tax.tsx               Tax for a year
    tax/                  Declaration helper, typed-in figures, older statements
    close-loss.tsx        What closing a loss would change
    trade.tsx             Buy/sell preview sheet
    settings.tsx          Display currency, tax country rule, lock, alerts, copies
    connect/              Connecting Interactive Brokers and eToro
    account/[broker].tsx  Typing in an account
  api/
    types.ts              Contract between app and backend
    client.ts             Chooses your accounts or the sample data
    queries.ts            TanStack Query hooks
  book/                   Your accounts: storage, totals, exposure, splits
  brokers/                Read-only connections
  prices/                 Yahoo prices and exchange rates
  copies/                 Saving and restoring copies
  watchlist/              Stocks you follow, and the stock page's data
  news/                   Headlines for what you hold and follow
  price-alerts/           Saved alerts and the check that settles them
  lock/                   The optional app lock and the cover for the app switcher
  find/, income/          Comparing options to sell, and what closed ones made
  whatif/, worth/         A fall or rise in prices, and what deserves a look
  practice/, journal/     The practice account, and notes on trades
  tax/                    Tax rules by year, results, older statements, closing a loss
  mock-server/            Sample data
    brokers/etoro.ts      Raw eToro-shaped payloads + adapter
    brokers/ibkr.ts       Raw IBKR-shaped payloads + adapter
    adapter.ts            BrokerAdapter interface every broker implements
    server.ts             Merges brokers: portfolio, markets, routes, trade quotes
    exposure.ts           Look-through, delta- and beta-weighted exposure
    options.ts            Pairs short options with shares / cash, risk flags
    greeks.ts             Black-Scholes Greeks
    wheel.ts              Wheel cycles from trade history
    dividends.ts          Projected dividends and withholding
    tax.ts                Romanian tax per year and source country
    market.ts             Reference prices, FX rates, tax rates
    history.ts            Seeded price history
  components/             UI, including BarFieldChart (the signature chart)
  lib/                    Formatting, database, Keychain, local alerts
  theme/tokens.ts         Colors, type scale, radii
  state/settings.tsx      Persisted settings
```

## Adding a broker

1. Create `src/mock-server/brokers/<name>.ts` implementing `BrokerAdapter`. Map the broker's raw instruments and positions to canonical instrument ids and a `Form`, and implement its fee schedule in `quote`.
2. Add it to `adapters` in `src/mock-server/server.ts` and its id to `BrokerId` in `src/api/types.ts`.

## Roadmap

- [ ] More brokers: Trading 212, Revolut
- [ ] Real IBKR Greeks via a market data subscription (the mock uses Black-Scholes)
- [ ] Tax: XTB accounts, and official BNR rates
- [ ] Editable concentration limits
- [ ] Dark mode (colors are already tokens)

Design notes, decisions and status are in [PLANNING.md](PLANNING.md).

> [!IMPORTANT]
> Not financial or tax advice. Tax rates are unverified and need checking every year. Ask an accountant before you declare.
