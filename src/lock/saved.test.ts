import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lockSetting, type ValueStore } from './saved.ts';

function fake(value: string | null, broken: { read?: boolean; write?: boolean; lose?: boolean } = {}) {
  const kept = { value };
  const store: ValueStore = {
    getItem: () => {
      if (broken.read) throw new Error('no');
      return kept.value;
    },
    setItem: (next) => {
      if (broken.write) throw new Error('no');
      if (!broken.lose) kept.value = next;
    },
  };
  return { kept, setting: lockSetting(() => store) };
}

test('never set is off, and only the two known values are believed', () => {
  assert.equal(fake(null).setting.read(), 'off');
  assert.equal(fake('off').setting.read(), 'off');
  assert.equal(fake('on').setting.read(), 'on');
  for (const other of ['', '1', 'true', 'ON']) assert.equal(fake(other).setting.read(), 'unreadable');
});

test('a read that fails is unreadable, not off', () => {
  assert.equal(fake('off', { read: true }).setting.read(), 'unreadable');
  assert.equal(lockSetting(() => { throw new Error('no module'); }).read(), 'unreadable');
});

test('where nothing can keep it, as on the web, there is no lock', () => {
  const setting = lockSetting(() => null);
  assert.equal(setting.read(), 'off');
  assert.equal(setting.save(true), false);
});

test('saving says whether the choice was kept', () => {
  const { kept, setting } = fake(null);
  assert.equal(setting.save(true), true);
  assert.equal(kept.value, 'on');
  assert.equal(setting.save(false), true);
  assert.equal(kept.value, 'off');
  assert.equal(fake(null, { write: true }).setting.save(true), false);
  assert.equal(fake(null, { lose: true }).setting.save(true), false);
  assert.equal(fake('off', { read: true }).setting.save(false), false);
});

test('unlocking saves the lock again only after it could not be read', () => {
  const damaged = fake('?');
  damaged.setting.read();
  damaged.setting.repair();
  assert.equal(damaged.kept.value, 'on');

  const fine = fake('on');
  fine.setting.read();
  fine.kept.value = 'off';
  fine.setting.repair();
  assert.equal(fine.kept.value, 'off');

  // Still broken: the app carries on
  const broken = fake(null, { read: true, write: true });
  broken.setting.read();
  assert.doesNotThrow(() => broken.setting.repair());
});
