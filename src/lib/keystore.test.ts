import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createKeys, type KeyStore } from './keystore.ts';

test('saves, reads and deletes with the given protection', async () => {
  const saved = new Map<string, string>();
  const asked: string[] = [];
  const store: KeyStore<string> = {
    getItemAsync: async (n, o) => (asked.push(o), saved.get(n) ?? null),
    setItemAsync: async (n, v, o) => void (asked.push(o), saved.set(n, v)),
    deleteItemAsync: async (n, o) => void (asked.push(o), saved.delete(n)),
  };
  const keys = createKeys(() => store, () => 'this device only');
  await keys.set('a', 'invented');
  assert.equal(await keys.get('a'), 'invented');
  await keys.remove('a');
  assert.equal(await keys.get('a'), null);
  assert.deepEqual([...new Set(asked)], ['this device only']);
});

test('an error never carries the key or the system message', async () => {
  const fail = async (_name: string, value: string) => {
    throw new Error(`could not store ${value}`);
  };
  const keys = createKeys(
    () => ({ setItemAsync: fail, getItemAsync: async () => null, deleteItemAsync: async () => {} }),
    () => null,
  );
  await assert.rejects(keys.set('a', 'invented-secret'), (error: Error) => {
    assert.doesNotMatch(`${error.message} ${error.stack} ${String(error.cause)}`, /invented-secret|could not store/);
    return true;
  });
});
