import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryDatabase } from '../book/memory-db.ts';
import { createSavedBook } from '../book/sql-book.ts';
import type { BookDividend, BookTrade, PaymentRow } from '../book/types.ts';
import { holding } from './fixtures.ts';
import { createTaxService } from './service.ts';
import { createTaxStore } from './store.ts';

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
      made.push({ thing, ms: clock + (chance(0.5) ? 0 : i * 1000), qty: sell ? -qty : qty, price, fee, realized, id: `x${++number}`, order });
    }
    rows.push(...made);
    if (cancelled) {
      held[thing] = before;
      const later = chance(0.5) ? 0 : 600_000;
      for (const m of made) rows.push({ ...m, ms: m.ms + later, qty: -m.qty, fee: -m.fee, realized: -m.realized, id: `${m.id}:cancel`, cancel: true });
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

/** The same history as a file tells it: one line for each order, on its own clock */
function file({ rows, payments }: Made, span: string[], shift: number, unnamed: boolean) {
  const orders = Map.groupBy(rows, (r) => `${r.order}${r.cancel ? 'c' : ''}`);
  const sum = (list: Row[], of: (r: Row) => number) => list.reduce((s, r) => s + of(r), 0);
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
        .map((span) => async () => tax.saveStatement(await tax.previewStatement(file(made, span, shift, chance(0.4)))));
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
            if (Math.abs(got - want) > 0.3) problem(`${codes[thing]} ${basis} ${cents(got)}, not ${cents(want)}`);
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
