import assert from 'node:assert/strict';
import test from 'node:test';
import { createStandInBook } from '../book/standin/book.ts';
import type { BookData } from '../book/types.ts';
import { checkCopy, makeCopy, maxCopyBytes } from './format.ts';
import type { CopyPart } from './format.ts';
import { createCopyService } from './service.ts';
import type { CopyFiles } from './service.ts';

const start = new Date('2026-12-11T12:00:00Z');
const now = (offset: number) => new Date(start.getTime() + offset * 86_400_000);
const day = (date: Date) => date.toISOString().slice(0, 10);
const empty: BookData = { accounts: [], trades: [], dividends: [], totals: [] };

function fixture() {
  const book = createStandInBook(start);
  const disk = new Map<string, string>();
  const files: CopyFiles = {
    list: async () => [...disk.keys()],
    async read(name) { return disk.get(name)!; },
    async publish(name, text) {
      assert.ok(!disk.has(name));
      disk.set(name, text);
    },
    async remove(name) { disk.delete(name); },
  };
  const service = createCopyService(files, {
    everything: book.everything,
    replace: (copy) => book.replace(copy.book),
  }, () => []);
  const auto = (date: Date) => service.auto(date, day(date), () => true);
  return { book, disk, files, service, auto };
}

test('validates the whole book and rejects truncated or oversized copies', async () => {
  const data = await fixture().book.everything();
  const serialized = makeCopy(data, start.toISOString(), {}, []);
  assert.deepEqual(checkCopy(serialized, []).book, data);
  assert.throws(() => checkCopy(serialized.slice(0, -7), []), /damaged or incomplete/);
  assert.throws(() => checkCopy(' '.repeat(maxCopyBytes + 1), []), /too large/);
  assert.throws(() => checkCopy('é'.repeat(maxCopyBytes / 2 + 1), []), /too large/);
  for (const edit of [
    (data: BookData) => { data.accounts[0].holdings[0].lots[0].price = '1' as unknown as number; },
    (data: BookData) => { data.accounts[0].holdings[0].lots[0].boughtOn = '2027-02-29'; },
    (data: BookData) => { data.accounts[0].holdings[0].stated!.on = '2026-02-30T13:05:12Z'; },
    (data: BookData) => { data.accounts[0].holdings.push(data.accounts[0].holdings[0]); },
    (data: BookData) => { data.accounts[0].broker = 'other' as BookData['accounts'][number]['broker']; },
    (data: BookData) => { data.accounts[0].holdings[0].broker = 'etoro'; },
    (data: BookData) => { Object.assign(data.accounts[0], { extraField: true }); },
  ]) {
    const copy = JSON.parse(serialized);
    edit(copy.book);
    assert.throws(() => checkCopy(JSON.stringify(copy), []));
  }
  assert.throws(() => checkCopy(serialized.replace('"qty": 10,', '"qty": 1e400,'), []));
  data.accounts[0].holdings[0].moneyIn = Infinity;
  assert.throws(() => makeCopy(data, start.toISOString(), {}, []));
});

test('rejects older and newer formats and separates stand-in copies', () => {
  const text = makeCopy(empty, start.toISOString(), {}, []);
  assert.throws(() => checkCopy(text.replace('"version": 1', '"version": 0'), []), /older format/);
  assert.throws(() => checkCopy(text.replace('"version": 1', '"version": 2'), []), /newer version/);
  const sample = makeCopy(empty, start.toISOString(), {}, [], true);
  assert.throws(() => checkCopy(sample, []), /different data mode/);
  assert.deepEqual(checkCopy(sample, [], true).book, empty);
});

test('a copy made before a module existed previews that part as empty', () => {
  const module: CopyPart = {
    name: 'watchlist', label: 'watchlist', check: (value) => Array.isArray(value) && value.every((v) => typeof v === 'string'),
    empty: () => [], read: async () => ['AAPL'],
  };
  const old = makeCopy(empty, start.toISOString(), {}, []);
  const preview = checkCopy(old, [module]);
  assert.deepEqual(preview.missingParts, ['watchlist']);
  assert.deepEqual(preview.parts.watchlist, []);
  const current = makeCopy(empty, start.toISOString(), { watchlist: ['AAPL'] }, [module]);
  assert.deepEqual(checkCopy(current, [module]).parts.watchlist, ['AAPL']);
  assert.throws(() => checkCopy(current, []), /can’t read/);
});

test('keeps seven daily copies and coalesces two calls on the same day', async () => {
  const { auto, disk } = fixture();
  await Promise.all([auto(start), auto(start)]);
  assert.equal(disk.size, 1);
  for (let offset = 1; offset < 8; offset++) await auto(now(offset));
  assert.equal(disk.size, 7);
  assert.ok(!disk.has(`day-${day(start)}.json`));
  assert.ok(disk.has(`day-${day(now(7))}.json`));
});

test('failed publication leaves the last seven intact and can be retried', async () => {
  const { auto, disk, files } = fixture();
  for (let offset = 0; offset < 7; offset++) await auto(now(offset));
  const good = new Map(disk);
  const publish = files.publish;
  files.publish = async () => { throw new Error('Write interrupted before publication'); };
  await assert.rejects(auto(now(7)), /interrupted/);
  assert.deepEqual(disk, good);
  files.publish = publish;
  await auto(now(7));
  assert.equal(disk.size, 7);
});

test('no daily file for an empty book, a stand-in book or a mode switch during a read', async () => {
  const { book, disk, files, service, auto } = fixture();
  const standIn = createCopyService(files, { everything: book.everything, replace: async () => {} }, () => [], true);
  await standIn.auto(start, day(start), () => true);
  let checks = 0;
  await service.auto(start, day(start), () => checks++ === 0);
  await book.replace(empty);
  await auto(start);
  assert.equal(disk.size, 0);
});

test('a daily file is kept for other data when there are no accounts', async () => {
  const { book, disk, files } = fixture();
  await book.replace(empty);
  let list: string[] = [];
  const part = { name: 'watchlist', label: 'watchlist', read: async () => list, check: () => true, empty: () => [] };
  const service = createCopyService(files, { everything: book.everything, replace: async () => {} }, () => [part]);
  await service.auto(start, day(start), () => true);
  assert.equal(disk.size, 0);
  list = ['AAPL'];
  await service.auto(start, day(start), () => true);
  assert.equal(disk.size, 1);
});

test('first saves the current state, then asks the atomic store to replace it once', async () => {
  const { book, disk, files } = fixture();
  const original = await book.everything();
  const next = { ...empty, accounts: [original.accounts[2]], totals: [{ day: day(start), currency: 'USD', total: 80, changed: false }] };
  let writes = 0;
  let fail = true;
  const service = createCopyService(files, {
    everything: book.everything,
    async replace(copy) {
      writes++;
      const backup = [...disk.values()].at(-1)!;
      assert.deepEqual(checkCopy(backup, []).book, original);
      // Model the store staging accounts, then failing before its transaction commits.
      const staged = { ...original, accounts: copy.book.accounts };
      if (fail) throw new Error('Could not write history');
      await book.replace({ ...staged, totals: copy.book.totals });
    },
  }, () => []);
  const checked = service.preview(makeCopy(next, start.toISOString(), {}, []));
  await assert.rejects(service.restore(checked, start, () => true), /Could not write history/);
  assert.deepEqual(await book.everything(), original);
  fail = false;
  await service.restore(checked, start, () => true);
  assert.deepEqual(await book.everything(), next);
  assert.equal(writes, 2);
  assert.equal(disk.size, 2);
});

test('a failed safety copy prevents any replacement', async () => {
  const { book, files, service } = fixture();
  const original = await book.everything();
  files.publish = async () => { throw new Error('No free space'); };
  const checked = service.preview(makeCopy(empty, start.toISOString(), {}, []));
  await assert.rejects(service.restore(checked, start, () => true), /No free space/);
  assert.deepEqual(await book.everything(), original);
});
test('copies made before and after option details were saved both open', async () => {
  const data = await fixture().book.everything();
  const old = { id: 'T1', broker: 'ibkr', holding: 'ibkr:2', form: 'option', at: '2026-03-20', qty: 1, price: 0, fee: 0, currency: 'USD', realized: 0, country: null } as const;
  data.trades = [
    old,
    { ...old, id: 'T2', how: 'assigned', closes: true, option: { underlying: 'ibkr:1', code: null, symbol: 'ACME', kind: 'put', strike: 90, expiry: '2026-03-20', multiplier: 100 } },
  ];
  assert.deepEqual(checkCopy(makeCopy(data, start.toISOString(), {}, []), []).book.trades, data.trades);
  const bad = JSON.parse(makeCopy(data, start.toISOString(), {}, []));
  bad.book.trades[1].option.secret = 'x';
  assert.throws(() => checkCopy(JSON.stringify(bad), []));
});
