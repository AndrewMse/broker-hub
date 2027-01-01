/**
 * Long random runs with fixed seeds. After every step the books balance, the saved account follows
 * from its fills, and nothing sold is left without what backs it.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { desk, option, share } from './fixtures.ts';
import type { Instrument, OrderInput } from './types.ts';

type Split = { date: string; ratio: number };

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const day = (t: number) => new Date(t).toISOString().slice(0, 10);
const weekend = (t: number) => [0, 6].includes(new Date(t).getUTCDay());

async function run(seed: number, steps: number, seen: Map<string, number>) {
  const r = random(seed);
  const pick = <T>(list: T[]) => list[Math.floor(r() * list.length)];
  const symbols = ['AAA', 'BBB', 'CCC'];
  let now = Date.parse('2026-01-05T16:00:00Z');
  const d = desk(new Date(now).toISOString());
  const prices = new Map(symbols.map((s) => [s, 20 + r() * 80]));
  const publish = () => prices.forEach((price, symbol) => d.world.stock(symbol, Math.round(price * 100) / 100));
  publish();
  if (r() < 0.7) await d.limitsOff();
  await d.cash(pick([5_000, 30_000, 100_000]));

  const expiry = () => {
    let t = now + Math.floor(1 + r() * 20) * 86_400_000;
    while (weekend(t)) t += 86_400_000;
    return day(t);
  };
  const instrument = async (): Promise<Instrument> => {
    const held = (await d.state()).positions;
    if (held.length && r() < 0.5) return pick(held).instrument;
    const symbol = pick(symbols);
    if (r() < 0.4) return share(symbol);
    const strike = Math.max(1, Math.round(prices.get(symbol)! * (0.85 + r() * 0.3)));
    return option(symbol, pick(['put', 'call']), strike, expiry());
  };
  const order = async (): Promise<OrderInput> => {
    const i = await instrument();
    const held = await d.held(i);
    const closeOnly = held !== 0 && r() < 0.3;
    const side = closeOnly ? (held > 0 ? 'sell' : 'buy') : pick(['buy', 'sell'] as const);
    const qty = i.kind === 'share' ? pick([1, 10, 100, 100, 2.5, 200]) : pick([1, 1, 2, 3]);
    const input = d.order(i, side, closeOnly ? Math.min(qty, Math.abs(held)) : qty, { closeOnly });
    if (r() >= 0.3) return d.confirm(input);
    const price = (await d.practice.preview(input)).price ?? 5;
    return { ...input, limit: Math.max(0.01, Math.round(price * (0.9 + r() * 0.2) * 100) / 100) };
  };

  for (let step = 0; step < steps; step++) {
    const what = r();
    let frozenClosed = false;
    if (what < 0.5) {
      const outcome = await d.practice.place(await order());
      seen.set(outcome.problem?.code ?? outcome.status, (seen.get(outcome.problem?.code ?? outcome.status) ?? 0) + 1);
    } else if (what < 0.68) {
      // Days pass, prices move, and some closes arrive late
      now += Math.floor(1 + r() * 3) * 86_400_000;
      d.at(new Date(now).toISOString());
      for (const s of symbols) prices.set(s, Math.max(3, prices.get(s)! * (0.9 + r() * 0.21)));
      publish();
      for (const p of (await d.state()).positions) {
        const i = p.instrument;
        if (i.kind === 'option' && i.expiry <= day(now) && r() < 0.8) {
          const splits: Split[] = d.world.stocks.get(i.symbol)!.splits.filter((s: Split) => s.date > i.expiry);
          d.world.close(i.symbol, i.expiry, (prices.get(i.symbol)! * (0.95 + r() * 0.1)) / splits.reduce((a: number, s: Split) => a * s.ratio, 1));
        }
      }
      await d.practice.catchUp();
    } else if (what < 0.72) {
      const symbol = pick(symbols);
      const splits: Split[] = d.world.stocks.get(symbol)!.splits;
      if (!splits.some((s) => s.date >= day(now))) {
        const ratio = r() < 0.8 ? pick([2, 3, 4]) : pick([1.5, 0.2]);
        now += 86_400_000;
        d.at(new Date(now).toISOString());
        prices.set(symbol, prices.get(symbol)! / ratio);
        d.world.stock(symbol, Math.round(prices.get(symbol)! * 100) / 100, { splits: [...splits, { date: day(now), ratio }] });
        seen.set('split', (seen.get('split') ?? 0) + 1);
      }
    } else if (what < 0.76) {
      const frozen = (await d.state()).stocks.find((s) => s.frozen);
      if (frozen) frozenClosed = (await d.practice.closeFrozen(frozen.symbol)).ok;
    } else if (what < 0.82) {
      const held = (await d.state()).positions.find((p) => p.instrument.kind === 'option' && p.qty < 0);
      if (held && held.instrument.kind === 'option') {
        const buy = await d.confirm(d.order(held.instrument, 'buy', -held.qty, { closeOnly: true }));
        const sell = await d.confirm(d.order({ ...held.instrument, expiry: expiry() }, 'sell', -held.qty));
        const result = await d.practice.startRoll({ id: `roll${step}`, buy, sell });
        seen.set(`roll ${result.step}`, (seen.get(`roll ${result.step}`) ?? 0) + 1);
      }
    } else if (what < 0.86) {
      const live = (await d.state()).orders.find((o) => o.status === 'waiting');
      if (live) await d.practice.cancel(live.id);
    } else if (what < 0.89) {
      await d.practice.setPaused(r() < 0.3);
    } else if (what < 0.92) {
      d.restart();
    } else {
      await d.practice.catchUp();
    }

    const view = await d.balanced();
    const where = `seed ${seed}, step ${step}`;
    assert.ok(view.total !== null || d.world.down || view.positions.some((p) => p.waitingForClose), where);
    if (!frozenClosed && view.setAside > 0 && !view.positions.some((p) => p.frozen)) {
      assert.ok(view.freeCash > -0.01, `${where}: ${view.freeCash} free with ${view.setAside} set aside`);
    }
    for (const p of view.positions) assert.equal(p.sharesMissing, 0, `${where}: ${p.name} lacks shares`);
    for (const p of view.positions) if (p.instrument.kind === 'option') assert.ok(Math.abs(p.qty - Math.round(p.qty)) < 1e-9, where);
  }
  const state = await d.state();
  for (const fill of state.fills) seen.set(fill.source, (seen.get(fill.source) ?? 0) + 1);
}

test('the books balance and stay covered through long random runs', async () => {
  const seen = new Map<string, number>();
  for (let seed = 1; seed <= 40; seed++) await run(seed, 150, seen);
  // The runs really did reach the hard places
  for (const reached of ['filled', 'order', 'expiry', 'assignment', 'frozen', 'split', 'roll done', 'notEnoughCash', 'notEnoughShares', 'sharesPromised']) {
    assert.ok(seen.get(reached), `never reached ${reached}: ${JSON.stringify([...seen])}`);
  }
});
