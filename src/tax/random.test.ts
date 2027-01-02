import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import { createSavedBook } from '../book/sql-book.ts';
import type { BookDividend, BookTrade, PaymentRow } from '../book/types.ts';
import { suggestedEntries, pickAmounts } from '../components/close-loss/amount.ts';
import { closeLoss } from './close-loss.ts';
import { account, holding, sale, yearData } from './fixtures.ts';
import { emptyInputs } from './inputs.ts';
import { createTaxService } from './service.ts';
import { createTaxStore } from './store.ts';
import { resultsOf } from './trades.ts';
import { computeYear } from './year.ts';

/**
 * Invented histories, told by a connection and by files that overlap, cut, sum up and run on another
 * clock. The years' figures are set against a separate calculation: a figure may say that it isn't
 * known, but one that doesn't must be right. `SEED`, `RUNS` and `SECONDS` make it longer.
 */
const env = (name: string, otherwise: number) => Number(process.env[name] ?? otherwise);
const seed = env('SEED', 1);
const seconds = env('SECONDS', 20);

const dayMs = 86_400_000;
const ids = ['1', '2'];
const codes = ['AAA', 'BBB'];
const isins = ['US0378331005', 'US5949181045'];
const size = 5; // shares in an option, small so that the amounts stay alike
const now = () => new Date('2027-01-05T12:00:00Z');
const end = '2026-12-31';
const cents = (x: number) => Math.round(x * 100) / 100;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19);

interface Row {
  thing: number;
  option?: { id: string; strike: number };
  how?: 'assigned';
  ms: number;
  qty: number;
  price: number;
  fee: number;
  realized: number;
  id: string;
  order: number;
  cancel?: boolean;
}
interface Payment {
  thing: number;
  on: string;
  rows: { gross: number; withheld: number; booked: string }[];
}

function random(start: number) {
  let state = start | 0;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (a: number, b: number) => a + Math.floor(next() * (b - a + 1));
  return { int, chance: (p: number) => next() < p, one: <T>(list: T[]) => list[int(0, list.length - 1)] };
}

/** The year a US share sale is paid for in: the next working day */
function paidIn(ms: number) {
  let day = ms + dayMs;
  while ([0, 6].includes(new Date(day).getUTCDay())) day += dayMs;
  return iso(day).slice(0, 4);
}

/** `late`: with trades in the last days of December, which another clock could move to another tax year */
function history({ int, chance }: ReturnType<typeof random>, late: boolean) {
  const rows: Row[] = [];
  const held = ids.map(() => ({ lots: [] as { qty: number; cost: number }[], qty: 0, cost: 0 }));
  const truth = { average: new Map<string, number>(), broker: new Map<string, number>() };
  const add = (to: Map<string, number>, key: string, amount: number) => to.set(key, (to.get(key) ?? 0) + amount);
  const doubled = [0, 0];
  let number = 0;
  let order = 0;

  const days = Array.from({ length: int(4, 14) }, () =>
    late && chance(0.15) ? Date.parse(`${int(2024, 2026)}-12-${int(29, 31)}T00:00:00Z`) : Date.parse(`${int(2024, 2026)}-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 27)).padStart(2, '0')}T00:00:00Z`),
  );
  if (chance(0.5)) days.push(days[0], days[1], days[2] + dayMs);
  let clock = 0;
  for (const day of days.sort((a, b) => a - b)) {
    clock = Math.max(clock + int(1, 3600) * 1000, day + 34_200_000 + int(0, 7200) * 1000);
    // What is held is told as of the last day
    if (iso(clock).slice(0, 10) > end) break;
    const thing = int(0, 1);
    const mine = held[thing];
    // Two for one, and back later: the trades can then add up to what is held. Not a third time, which can
    // leave every figure of the broker as if there had been no split.
    if (mine.qty && doubled[thing] < 2 && chance(0.12)) {
      const times = !doubled[thing] ? 2 : mine.qty % 2 ? 1 : 0.5;
      if (times !== 1) doubled[thing]++;
      mine.qty *= times;
      for (const lot of mine.lots) lot.qty *= times;
    }
    const sell = mine.qty > 0 && chance(0.55);

    if (!sell && iso(clock + 21 * dayMs).slice(0, 10) <= end && chance(0.2)) {
      // A put sold, and assigned within the month: its money goes into the cost of the shares
      const contracts = int(1, 3);
      const option = { id: `9${++number}`, strike: int(50, 150) };
      const premium = int(50, 400) / 100;
      const fee = int(0, 100) / 100;
      rows.push({ thing, option, ms: clock, qty: -contracts, price: premium, fee, realized: 0, id: `x${number}`, order: ++order });
      clock += int(0, 20) * dayMs + 3_600_000;
      const qty = contracts * size;
      const cost = qty * option.strike - (qty * premium - fee);
      rows.push({ thing, option, how: 'assigned', ms: clock, qty: contracts, price: 0, fee: 0, realized: 0, id: `x${++number}`, order: ++order });
      rows.push({ thing, how: 'assigned', ms: clock, qty, price: option.strike, fee: 0, realized: 0, id: `x${++number}`, order: ++order });
      mine.lots.push({ qty, cost });
      mine.qty += qty;
      mine.cost += cost;
      continue;
    }

    order++;
    const total = sell ? int(1, mine.qty) : int(1, 12);
    const parts = Math.min(total, chance(0.5) ? 1 : int(2, 4));
    const base = chance(0.3) ? 100 : int(5000, 15000) / 100;
    const cancelled = chance(0.12);
    const before = structuredClone(mine);
    const made: Row[] = [];
    const apart = chance(0.5) ? 0 : 1000;
    let left = total;
    for (let i = 0; i < parts; i++) {
      const qty = i === parts - 1 ? left : int(1, left - (parts - 1 - i));
      left -= qty;
      const price = chance(0.6) ? base : cents(base + int(-5, 5) / 100);
      const fee = chance(0.5) ? 0 : int(10, 200) / 100;
      let realized = 0;
      if (sell) {
        let cost = 0;
        for (let need = qty; need; ) {
          const lot = mine.lots[0];
          const take = Math.min(need, lot.qty);
          const part = (lot.cost * take) / lot.qty;
          cost += part;
          lot.cost -= part;
          lot.qty -= take;
          need -= take;
          if (!lot.qty) mine.lots.shift();
        }
        realized = qty * price - fee - cost;
        const average = (mine.cost * qty) / mine.qty;
        if (!cancelled) {
          const key = `${thing}:${paidIn(clock)}`;
          add(truth.average, key, qty * price - fee - average);
          add(truth.broker, key, realized);
        }
        mine.qty -= qty;
        mine.cost -= average;
      } else {
        mine.lots.push({ qty, cost: qty * price + fee });
        mine.qty += qty;
        mine.cost += qty * price + fee;
      }
      made.push({ thing, ms: clock + i * apart, qty: sell ? -qty : qty, price, fee, realized, id: `x${++number}`, order });
    }
    rows.push(...made);
    if (cancelled) {
      held[thing] = before;
      const later = chance(0.5) ? 0 : 600_000;
      // Under the number of its trade, or one of its own
      const own = chance(0.4);
      for (const m of made) rows.push({ ...m, ms: m.ms + later, qty: -m.qty, fee: -m.fee, realized: -m.realized, id: `${own ? `x${++number}` : m.id}:cancel`, cancel: true });
      clock += 700_000;
    }
  }

  const payments: Payment[] = [];
  for (let i = 0; i < int(0, 5); i++) {
    const thing = int(0, 1);
    const on = chance(0.5) ? '2026-06-01' : `2026-0${int(1, 9)}-10`;
    if (payments.some((p) => p.thing === thing && p.on === on)) continue;
    const gross = chance(0.5) ? 7 : int(100, 5000) / 100;
    const taken = cents(gross * 0.15);
    const payment: Payment = { thing, on, rows: [{ gross, withheld: 0, booked: on }, { gross: 0, withheld: taken, booked: on }] };
    if (chance(0.4)) {
      const booked = iso(Date.parse(on) + int(5, 100) * dayMs).slice(0, 10);
      payment.rows.push({ gross: 0, withheld: -taken, booked }, { gross: 0, withheld: cents(gross * 0.1), booked });
    }
    payments.push(payment);
  }
  return { rows, held, truth, payments };
}

const sum = (list: Row[], of: (r: Row) => number) => list.reduce((s, r) => s + of(r), 0);
type Made = ReturnType<typeof history>;
const inside = (day: string, [from, to]: string[]) => day >= from && day <= to;

/** What one report of the connection holds */
function connection({ rows, held, payments }: Made, span: string[], dayOnly: boolean, dated: boolean) {
  const trades = rows.filter((r) => inside(iso(r.ms).slice(0, 10), span)).map((r): BookTrade => ({
    id: r.id, broker: 'ibkr', holding: `ibkr:${r.option?.id ?? ids[r.thing]}`, form: r.option ? 'option' : 'share', at: dayOnly ? iso(r.ms).slice(0, 10) : iso(r.ms),
    qty: r.qty, price: r.price, fee: r.fee, currency: 'USD', realized: r.realized, country: 'US', name: codes[r.thing],
    ...(r.option && { option: { underlying: `ibkr:${ids[r.thing]}`, code: null, symbol: codes[r.thing], kind: 'put' as const, strike: r.option.strike, expiry: end, multiplier: size } }),
    ...(r.how && { how: r.how }),
  }));
  const dividends = payments.flatMap((p): BookDividend[] => {
    const listed: PaymentRow[] = p.rows.filter((r) => inside(r.booked, span)).map(({ gross, withheld, booked }) => ({ gross, withheld, from: span[0], to: span[1], ...(dated && { on: booked }) }));
    if (!listed.length) return [];
    const sum = (of: 'gross' | 'withheld') => cents(listed.reduce((s, r) => s + r[of], 0));
    return [{ id: `div:${ids[p.thing]}:${p.on}:USD`, broker: 'ibkr', holding: `ibkr:${ids[p.thing]}`, paidOn: p.on, gross: sum('gross'), withheld: sum('withheld'), currency: 'USD', country: 'US', name: codes[p.thing], rows: listed }];
  });
  const holdings = held.flatMap((h, i) => (h.qty ? [holding({ id: `ibkr:${ids[i]}`, qty: h.qty, lots: h.lots.map((l) => ({ boughtOn: '2026-01-05', qty: l.qty, price: l.cost / l.qty })) })] : []));
  return { account: { broker: 'ibkr' as const, source: 'connected' as const, asOf: span[1], covered: [{ from: span[0], to: span[1] }], cash: [], holdings }, trades, dividends };
}

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const long = (day: string) => `${months[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8))}, ${day.slice(0, 4)}`;

/** The same history as a file tells it: one line for each order, or two in other parts than the connection's, on its own clock */
function file({ rows, payments }: Made, span: string[], shift: number, unnamed: boolean, apart: boolean) {
  const orders = new Map(
    [...Map.groupBy(rows, (r) => `${r.order}${r.cancel ? 'c' : ''}`)].flatMap(([key, list]): [string, Row[]][] => {
      const total = sum(list, (r) => r.qty);
      const first = Math.sign(total) * Math.floor(Math.abs(total) * 0.7);
      if (!apart || list.length < 2 || list.some((r) => r.price !== list[0].price || Math.abs(r.realized / r.qty - list[0].realized / list[0].qty) > 0.002) || !first || first === total) return [[key, list]];
      const part = (row: Row, qty: number): Row => ({ ...row, qty, fee: (sum(list, (r) => r.fee) * qty) / total, realized: (sum(list, (r) => r.realized) * qty) / total });
      return [[key, [part(list[0], first)]], [`${key}+`, [part(list.at(-1)!, total - first)]]];
    }),
  );
  const symbol = (r: Row) => (r.option ? `${codes[r.thing]} ${r.option.id}` : codes[r.thing]);
  const named = new Set<string>();
  const trades = [...orders.values()].flatMap((list) => {
    const at = iso(list.at(-1)!.ms + shift);
    if (!inside(at.slice(0, 10), span)) return [];
    const [first] = list;
    named.add(codes[first.thing]);
    const qty = sum(list, (r) => r.qty);
    const code = first.cancel ? 'Ca' : first.how ? 'A;O' : 'O';
    return [`Trades,Data,Order,${first.option ? 'Equity and Index Options' : 'Stocks'},USD,${symbol(first)},"${at.replace('T', ', ')}",${qty},${Number((sum(list, (r) => r.qty * r.price) / qty).toFixed(6))},${(-sum(list, (r) => r.fee)).toFixed(4)},${cents(sum(list, (r) => r.realized))},${code}`];
  });
  const paid = (of: 'gross' | 'withheld') =>
    payments.flatMap((p) => p.rows.filter((r) => r[of] && inside(r.booked, span)).map((r) => `${of === 'gross' ? 'Dividends' : 'Withholding Tax'},Data,USD,${p.on},${codes[p.thing]}(${isins[p.thing]}) Cash Dividend${of === 'gross' ? '' : ' - US Tax'},${of === 'gross' ? r.gross : -r.withheld}`));
  const head = (section: string) => `${section},Header,Currency,Date,Description,Amount`;
  const info = 'Financial Instrument Information';
  const options = [...new Map(rows.filter((r) => r.option).map((r) => [r.option!.id, r])).values()];
  return [
    'Statement,Header,Field Name,Field Value',
    'Statement,Data,Title,Activity Statement',
    `Statement,Data,Period,"${long(span[0])} - ${long(span[1])}"`,
    'Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,Comm/Fee,Realized P/L,Code',
    ...trades,
    `${info},Header,Asset Category,Symbol,Description,Conid,Security ID,Type`,
    ...codes.flatMap((code, i) => (unnamed && !named.has(code) ? [] : [`${info},Data,Stocks,${code},${code} INC,${ids[i]},${isins[i]},COMMON`])),
    `${info},Header,Asset Category,Symbol,Description,Conid,Underlying,Multiplier,Expiry,Type,Strike`,
    ...options.map((r) => `${info},Data,Equity and Index Options,${symbol(r)},PUT,${r.option!.id},${codes[r.thing]},${size},${end},P,${r.option!.strike}`),
    ...[...(paid('gross').length ? [head('Dividends'), ...paid('gross')] : []), ...(paid('withheld').length ? [head('Withholding Tax'), ...paid('withheld')] : [])],
  ].join('\n');
}

const modes = { plain: {}, otherClock: { shifted: true }, settled: { shifted: true, answer: true }, daysOnly: { dayOnly: true } } as Record<string, { shifted?: boolean; answer?: boolean; dayOnly?: boolean }>;

for (const [mode, { shifted, answer, dayOnly = false }] of Object.entries(modes)) {
  test(`random histories, ${mode}: what isn’t said to be in doubt is right`, async () => {
    const started = Date.now();
    const seen = { runs: 0, years: 0, firm: 0, average: 0, wrong: [] as string[] };
    for (let run = 0; run < env('RUNS', 60) && Date.now() - started < seconds * 1000; run++) {
      const dice = random(seed * 100_000 + run);
      const { chance, int, one } = dice;
      const made = history(dice, !shifted);
      const from = chance(0.5) ? '2023-12-01' : chance(0.5) ? '2026-01-01' : `2025-${String(int(1, 12)).padStart(2, '0')}-05`;
      const shift = shifted ? one([5, 7, -6, 12]) * 3_600_000 : 0;
      const { db } = memoryDatabase();
      const book = createSavedBook(db, now);
      const store = createTaxStore(db);
      const tax = createTaxService({
        book, store: () => store, now, changed: async () => {},
        prices: { leiFor: async () => ({ ok: true, value: { average: 1 } }) } as never,
        addHistory: (trades, dividends, asOf) => book.addHistory({ broker: 'ibkr', source: 'typed', asOf, cash: [], holdings: [] }, trades, dividends),
      });
      for (const year of [2025, 2026]) await tax.setOtherIncome(year, 0);

      const report = async (span: string[]) => {
        const got = connection(made, span, dayOnly, chance(0.5));
        await book.save(got.account, got.trades, got.dividends);
      };
      const steps = [['2023-12-01', '2024-12-31'], ['2025-01-01', '2025-12-31'], ['2026-01-01', end], ['2026-01-01', '2026-06-15'], ['2025-06-01', '2026-03-10']]
        .filter(() => chance(0.5))
        .map((span) => async () => tax.saveStatement(await tax.previewStatement(file(made, span, shift, chance(0.4), chance(0.4)))));
      // Sometimes an earlier, shorter report came first
      const reports = [...(chance(0.3) ? [[from, '2026-07-31']] : []), [from, end]];
      const places = reports.map(() => int(0, steps.length)).sort((a, b) => b - a);
      reports.reverse().forEach((span, i) => steps.splice(places[i], 0, () => report(span)));
      for (const step of steps) await step();

      const read = async (year: number) => {
        const figures = await tax.year(year, 'issuer');
        assert.ok(figures.kind === 'real' && figures.known);
        return figures;
      };
      for (let i = 0; answer && i < 60; i++) {
        const [pair] = (await Promise.all([2025, 2026].map(read))).flatMap((f) => f.gaps.flatMap((g) => (g.code === 'tradesToCheck' ? g.items : [])));
        if (!pair) break;
        await tax.settle(pair.key, true);
      }

      seen.runs++;
      for (const year of [2025, 2026]) {
        const figures = await read(year);
        seen.years++;
        const said = (codes: string[]) => figures.gaps.some((g) => codes.includes(g.code) || (g.code === 'coverage' && g.status !== 'whole'));
        const problem = (text: string) => seen.wrong.push(`run ${run}, ${year}: ${text}`);
        if (!said(['tradesToCheck', 'unknownResult', 'assignedAlone'])) {
          seen.firm++;
          ids.forEach((id, thing) => {
            const results = figures.results.filter((r) => r.holding === `ibkr:${id}`);
            const got = results.reduce((s, r) => s + r.amount!, 0);
            const basis = results[0]?.basis ?? 'broker';
            if (basis === 'average') seen.average++;
            const want = truth(made, basis).get(`${thing}:${year}`) ?? 0;
            if (Math.abs(got - want) > 0.5) problem(`${codes[thing]} ${basis} ${cents(got)}, not ${cents(want)}`);
          });
          if (figures.results.some((r) => r.kind === 'option')) problem('an assigned option has a result of its own');
        }
        if (!said(['dividendsToCheck', 'dividendsUnclear'])) {
          const want = (of: 'gross' | 'withheld') => (year === 2026 ? cents(made.payments.flatMap((p) => p.rows).reduce((s, r) => s + r[of], 0)) : 0);
          const got = [figures.totals.dividendsGross, figures.totals.withheld];
          if (Math.abs(got[0] - want('gross')) > 0.01 || Math.abs(got[1] - want('withheld')) > 0.01) problem(`dividends ${got}, not ${want('gross')},${want('withheld')}`);
        }
      }
    }
    if (process.env.SECONDS) console.log(mode, { ...seen, wrong: seen.wrong.length });
    assert.deepEqual(seen.wrong.slice(0, 10), []);
    assert.ok(seen.firm > seen.years / 4, 'too much is said to be in doubt');
  });
}

const truth = (made: Made, basis: 'average' | 'broker') => made.truth[basis];

/** Runs `once` with new dice, for as long as asked */
function many(runs: number, once: (dice: ReturnType<typeof random>, run: number) => void) {
  const started = Date.now();
  let run = 0;
  for (; run < runs * (env('RUNS', 60) / 60) && Date.now() - started < seconds * 1000; run++) once(random(seed * 1_000_000 + run), run);
  return run;
}

test('random trades in one share, with splits, short sales, parts of a share and days without times', () => {
  const seen = { average: 0, broker: 0, short: 0, split: 0, asked: 0, firmShort: 0, each: 0, cassFirm: 0, cassUnknown: 0 };
  const runs = many(3000, ({ int, chance, one }, run) => {
    const unit = one([1, 0.25, 5]);
    const mayShort = chance(0.3);
    const maySplit = chance(0.3);
    const dated = chance(0.4);
    const trades: BookTrade[] = [];
    let lots: { qty: number; cost: number }[] = [];
    let [qty, cost, split, short, closings] = [0, 0, 1, false, 0];
    let splits = 0;
    // Of each trade that closes something: whether it was sold short, and its result counted both ways
    const closed: { short: boolean; trip: number; average: number; broker: number }[] = [];
    let trip = 0;
    for (let day = 1, n = int(2, 6); n > 0; n--, day += int(1, 20)) {
      // Two for one, and back. A third could leave every figure of the broker as if there had been none.
      if (maySplit && qty && splits < 2 && chance(0.4)) {
        const times = splits++ ? 0.5 : 2;
        split *= times;
        qty *= times;
        lots = lots.map((l) => ({ qty: l.qty * times, cost: l.cost }));
      }
      for (let i = 0, count = int(1, 3); i < count; i++) {
        const size = unit * int(1, 8);
        const change = chance(0.5) ? size : mayShort ? -size : -Math.min(size, qty);
        if (!change) continue;
        const price = one([80, 100, 100, 120, int(5000, 15000) / 100]);
        const fee = chance(0.7) ? 0 : int(1, 100) / 100;
        const each = price + fee / change;
        const side = Math.sign(qty);
        const closes = side === -Math.sign(change) ? Math.min(Math.abs(change), Math.abs(qty)) : 0;
        let result = 0;
        if (closes) {
          // What the closed units had cost, or brought in: the oldest ones', and the average of all
          let left = closes;
          let oldest = 0;
          while (left) {
            const part = Math.min(left, Math.abs(lots[0].qty));
            const of = (lots[0].cost * part) / Math.abs(lots[0].qty);
            oldest += of;
            lots[0] = { qty: lots[0].qty - side * part, cost: lots[0].cost - of };
            if (!lots[0].qty) lots.shift();
            left -= part;
          }
          const middle = (cost * closes) / Math.abs(qty);
          result = side * closes * each - oldest;
          closed.push({ short: side < 0, trip, average: side * closes * each - middle, broker: result });
          cost -= middle;
          closings++;
        }
        const opens = Math.abs(change) - closes;
        if (opens) {
          lots.push({ qty: Math.sign(change) * opens, cost: Math.sign(change) * opens * each });
          cost += Math.sign(change) * opens * each;
        }
        if (!(Math.sign(qty + change) === side)) trip++;
        qty += change;
        if (qty < 0) short = true;
        const on = iso(Date.parse('2026-01-02T15:00:00Z') + day * dayMs + i * 60_000);
        trades.push(sale({ at: dated ? on.slice(0, 10) : on, qty: change, price, fee, realized: Math.abs(result) < 1e-9 ? 0 : cents(result) }));
      }
    }
    if (!trades.length) return;
    const holdings = qty ? [holding({ qty, lots: lots.map((l) => ({ boughtOn: null, qty: l.qty, price: l.cost / l.qty })) })] : [];
    const results = resultsOf(trades, [account({ asOf: '2026-12-31', holdings, covered: [{ from: '2025-12-01', to: '2026-12-31' }] })], 'issuer', emptyInputs());
    const got = results.reduce((s, r) => s + r.amount!, 0);
    const total = (of: typeof closed, by: 'average' | 'broker') => of.reduce((sum, c) => sum + c[by], 0);
    const [covers, sales] = [closed.filter((c) => c.short), closed.filter((c) => !c.short)];
    const whole = results.filter((r) => r.why && r.why !== 'short').length > 0;
    const basis = whole ? 'broker' : 'average';
    const asked = results.some((r) => r.why === 'short');
    // What was sold short has a firm result only where both ways of counting agree
    const apart = Math.max(0, ...covers.map((c) => Math.abs(c.average - c.broker)));
    const average = total(sales, 'average') + total(covers, 'average');
    if (asked) seen.asked++;
    else if (covers.length && !whole) seen.firmShort++;
    seen[basis]++;
    if (short) seen.short++;
    if (split !== 1) seen.split++;
    const want = whole ? total(closed, 'broker') : total(sales, 'average') + total(covers, 'broker');
    const told = `run ${run}: ${basis} ${got}, not ${want}\n${JSON.stringify(trades.map((t) => [t.at, t.qty, t.price, t.fee, t.realized]))}`;
    if (results.length) assert.ok(Math.abs(got - want) <= 0.05 * trades.length, told);
    if (results.length && !whole) assert.ok(asked ? apart > 0.01 : apart <= 0.05 * trades.length, `both ways ${apart} apart, ${asked ? 'asked' : 'firm'}, ${told}`);
    if (!maySplit && !dated) assert.equal(results.length, closings, `run ${run}: closed trades\n${told}`);
    // Each short sale by itself: one that is clear stays firm whatever another was
    if (!whole && results.length === closed.length) {
      closed.forEach((c, i) => {
        const most = Math.max(...covers.filter((o) => o.trip === c.trip).map((o) => Math.abs(o.average - o.broker)));
        if (!c.short || most <= 0.01) assert.equal(results[i].why, undefined, `${i} ${told}`);
        else if (most > 0.05 * trades.length) assert.equal(results[i].why, 'short', `${i} ${told}`);
      });
      seen.each++;
    }
    // CASS near a step: on the step of the true gain, or not known
    if (!short) {
      const gain = Math.max(0, average);
      const other = cents(Math.max(0, 24300 + int(-4000, 4000) / 10 - gain * one([0, 1, 1])));
      const f = computeYear(yearData({ trades, accounts: [account({ asOf: '2026-12-31', holdings, covered: [{ from: '2025-12-01', to: '2026-12-31' }] })], today: '2027-01-02', inputs: { ...emptyInputs(), otherIncome: [{ year: 2026, amount: other }] } }))!;
      seen[f.cass.certainty === 'unknown' ? 'cassUnknown' : 'cassFirm']++;
      if (f.cass.certainty !== 'unknown' && Math.abs(gain + other - 24300) > 1) assert.equal(f.cass.reached, gain + other > 24300 ? 0 : -1, `CASS of ${gain} and ${other}, ${told}`);
      if (basis === 'average' && results.length) assert.equal(f.cass.certainty, 'estimate', told);
    }
    // A plain history keeps the average price
    if (!maySplit && !dated) assert.equal(basis, 'average', told);
  });
  if (process.env.SECONDS) console.log('one share', { runs, ...seen });
  assert.ok(seen.average > runs / 5 && seen.broker > runs / 20);
});

test('random cancellations, some with a number and some without, leave the right result or a question', () => {
  const seen = { firm: 0, asked: 0 };
  const runs = many(3000, ({ int, chance, one }, run) => {
    const closes = Array.from({ length: int(1, 5) }, (_, i) =>
      sale({ id: `c${i}`, at: `2026-06-${10 + int(0, 2)}T1${i}:00:00`, qty: -1, price: one([20, 20, 20, 21]), realized: one([100, 400, 400, 800]), form: 'option', holding: 'ibkr:7' }));
    const undone = closes.filter(() => chance(0.4));
    const says = chance(0.6);
    const cancels = undone.map((t, i) => ({
      ...t, id: `${chance(0.5) ? t.id : `o${i}`}:cancel`, qty: 1, realized: says || chance(0.5) ? -t.realized! : one([null, 0]),
      at: chance(0.3) ? t.at : `2026-06-${int(13, 20)}T15:00:00`,
    }));
    const mixed = [...closes, ...cancels].sort(() => (chance(0.5) ? 1 : -1));
    const f = computeYear(yearData({ trades: mixed, accounts: [account({ covered: [{ from: '2025-12-01', to: '2026-12-30' }] })] }))!;
    const asked = f.gaps.some((g) => g.code === 'cancelUnclear');
    seen[asked ? 'asked' : 'firm']++;
    const want = closes.filter((t) => !undone.includes(t)).reduce((s, t) => s + t.realized!, 0);
    const told = `run ${run}: ${f.totals.net}, not ${want}\n${JSON.stringify(mixed.map((t) => [t.id, t.at, t.price, t.realized]))}`;
    if (!asked) assert.equal(f.totals.net, want, told);
    // One that says its result leaves nothing to ask
    if (says) assert.ok(!asked, told);
  });
  if (process.env.SECONDS) console.log('cancellations', { runs, ...seen });
});

test('random parts of a share: closing a loss is offered only for an amount the page takes that lowers the bill', () => {
  const seen = { offered: 0, not: 0 };
  const market = { quotes: new Map(), rates: new Map(), facts: new Map(), unreached: false };
  const runs = many(400, ({ int, one }, run) => {
    const lots = Array.from({ length: int(1, 4) }, (_, i) => ({ boughtOn: `2024-0${i + 1}-05`, qty: int(1, 9) * one([0.25, 0.25, 1]), price: one([10, 90, 130, 200, 600]) }));
    const size = lots.reduce((s, l) => s + l.qty, 0);
    const data = yearData({
      accounts: [account({ asOf: '2026-12-14', holdings: [holding({ qty: size, lots, stated: { price: 100, on: '2026-12-14' } })], covered: [{ from: '2025-12-01', to: '2026-12-14' }] })],
      trades: [sale({ holding: 'ibkr:gain', realized: int(1, 3000) })],
    });
    const key = 'ibkr:ibkr:1';
    const when = new Date('2026-12-15T12:00:00Z');
    const found = closeLoss(data, market, when)!;
    const due = (units: number) => closeLoss(data, market, when, { [key]: units })!.after.taxDue;
    const loss = (units: number) => {
      let left = units;
      return lots.reduce((s, l) => { const part = Math.min(left, l.qty); left -= part; return s + part * (l.price - 100); }, 0);
    };
    const amounts = size < 1 ? [0.25, 0.5, 0.75].filter((n) => n <= size) : [...Array.from({ length: Math.floor(size) }, (_, i) => i + 1), size];
    const [position] = found.positions;
    seen[position ? 'offered' : 'not']++;
    const told = `run ${run}: ${JSON.stringify({ lots, position, toZero: found.toZero })}`;
    const helps = amounts.some((n) => {
      const gain = data.trades[0].realized!;
      return Math.round(0.16 * Math.max(0, gain - loss(n))) < Math.round(0.16 * gain);
    });
    assert.equal(!!position, helps, told);
    if (!position) return;
    assert.ok(Math.abs(position.loss - Math.max(...amounts.map(loss))) < 0.011, told);
    assert.ok(due(position.units) < found.before.taxDue, told);
    const entries = suggestedEntries(found.positions, found.toZero);
    const { picks, errors } = pickAmounts(found.positions, entries);
    assert.deepEqual([picks, errors], [found.toZero, {}], told);
    // Enough to bring the gain to nothing when that can be done, and no more than needed
    const enough = amounts.filter((n) => loss(n) >= data.trades[0].realized! - 0.011);
    if (size >= 1) assert.equal(picks[key], enough[0] ?? position.units, told);
    else if (enough.length) assert.ok(loss(picks[key]) >= data.trades[0].realized! - 0.011, told);
  });
  if (process.env.SECONDS) console.log('closing a loss', { runs, ...seen });
});

test('random purchases with no known order: what is suggested lowers the tax in every order', () => {
  const seen = { offered: 0, not: 0 };
  const market = { quotes: new Map(), rates: new Map(), facts: new Map(), unreached: false };
  const runs = many(600, ({ int, chance, one }, run) => {
    const lots = Array.from({ length: int(2, 4) }, () => {
      const boughtOn = `2024-01-0${int(1, 2)}`;
      return { boughtOn, ...(chance(0.5) && { boughtAt: `${boughtOn}T1${int(0, 2)}:00:00` }), qty: int(1, 5), price: one([10, 60, 90, 130, 200]) };
    });
    const size = lots.reduce((s, l) => s + l.qty, 0);
    const gain = int(1, 1500);
    const data = (list: typeof lots) => yearData({
      accounts: [account({ asOf: '2026-12-14', holdings: [holding({ qty: size, lots: list, stated: { price: 100, on: '2026-12-14' } })] })],
      trades: [sale({ holding: 'ibkr:gain', realized: gain, form: 'option' })],
    });
    const of = (list: typeof lots) => closeLoss(data(list), market, new Date('2026-12-15T12:00:00Z'))!;
    const found = of(lots);
    const shuffled = of(lots.toReversed());
    const told = `run ${run}: ${JSON.stringify({ lots, gain, positions: found.positions, toZero: found.toZero })}`;
    assert.deepEqual([shuffled.positions, shuffled.toZero], [found.positions, found.toZero], told);
    const [position] = found.positions;
    seen[position ? 'offered' : 'not']++;
    if (!position) return;
    const orders = (left: typeof lots): (typeof lots)[] => (left.length ? left.flatMap((l, i) => orders(left.toSpliced(i, 1)).map((rest) => [l, ...rest])) : [[]]);
    const fits = (a: (typeof lots)[number], b: (typeof lots)[number]) => a.boughtOn < b.boughtOn || (a.boughtOn === b.boughtOn && (!a.boughtAt || !b.boughtAt || a.boughtAt <= b.boughtAt));
    for (const order of orders(lots).filter((o) => o.every((l, i) => i === 0 || fits(o[i - 1], l)))) {
      for (const units of [position.units, found.toZero['ibkr:ibkr:1']]) {
        let left = units;
        const loss = order.reduce((s, l) => { const part = Math.min(left, l.qty); left -= part; return s + part * (l.price - 100); }, 0);
        assert.ok(Math.round(0.16 * Math.max(0, gain - loss)) < Math.round(0.16 * gain), `${told} ${units} ${JSON.stringify(order)}`);
      }
    }
  });
  if (process.env.SECONDS) console.log('same day', { runs, ...seen });
  assert.ok(seen.offered > runs / 20);
});

test('random small results: an old loss uses the same total as that year’s own page', () => {
  const runs = many(300, ({ int }, run) => {
    const trades = Array.from({ length: int(1, 60) }, () => sale({ form: 'option', holding: `ibkr:${int(1, 9)}`, at: '2025-06-04T13:00:00', realized: int(-2000, 6000) / 1000 }));
    const rate = int(40000, 50000) / 10000;
    const more = { accounts: [account({ covered: [{ from: '2024-12-01', to: '2026-12-30' }] })], trades, rate: () => rate, inputs: { ...emptyInputs(), losses: [{ year: 2024, country: 'US', amount: int(1, 300), leftAtStartOf: null }] } };
    const [then, later] = [computeYear(yearData({ ...more, year: 2025 }))!, computeYear(yearData(more))!];
    assert.equal(later.carried[0].usedBefore, then.carried[0].usedNow, `run ${run}`);
  });
  if (process.env.SECONDS) console.log('old losses', { runs });
});
