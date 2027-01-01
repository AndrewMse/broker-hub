import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Api } from './contract.ts';
import { NotAvailableError } from './errors.ts';
import { createDataSwitch, routeApi } from './switch.ts';

const names = [
  'portfolio', 'markets', 'instrument', 'brokers', 'history', 'previewTrade', 'exposure',
  'options', 'premiumIncome', 'calendar', 'wheels', 'dividendProjection', 'taxYear',
];
const side = (label: string, only = names) => Object.fromEntries(only.map((n) => [n, async () => label])) as unknown as Api;
const ask = (api: Api, name: string) => (api as unknown as Record<string, () => Promise<unknown>>)[name]();

test('no account means sample, one account means real', async () => {
  let accounts = 0;
  const data = createDataSwitch(async () => accounts > 0);
  const api = routeApi(data, side('sample'), () => side('real'));
  assert.equal(data.mode, 'finding');
  assert.equal(await ask(api, 'portfolio'), 'sample');
  accounts = 1;
  await data.changed();
  for (const name of names) assert.equal(await ask(api, name), 'real', name);
  accounts = 0;
  await data.changed();
  assert.equal(await ask(api, 'portfolio'), 'sample');
});

test('what the real side lacks is "not available", never the sample', async () => {
  const data = createDataSwitch(async () => true);
  const api = routeApi(data, side('sample'), () => side('real', ['portfolio']));
  assert.equal(await ask(api, 'portfolio'), 'real');
  for (const name of names.slice(1)) await assert.rejects(ask(api, name), NotAvailableError, name);
});

test('if the accounts cannot be read, nothing is answered until they can', async () => {
  let broken = true;
  const data = createDataSwitch(async () => {
    if (broken) throw new Error('database');
    return true;
  });
  const api = routeApi(data, side('sample'), () => side('real'));
  await assert.rejects(ask(api, 'portfolio'), /database/);
  assert.equal(data.mode, 'failed');
  broken = false;
  assert.equal(await ask(api, 'portfolio'), 'real');
});

test('a question asked while the first account is being saved waits, and the newest look wins', async () => {
  const looks: ((has: boolean) => void)[] = [];
  const data = createDataSwitch(() => new Promise<boolean>((resolve) => looks.push(resolve)));
  const api = routeApi(data, side('sample'), () => side('real'));
  const first = data.refresh();
  looks[0](false);
  await first;

  const changed = data.changed();
  assert.equal(data.mode, 'finding');
  const asked = ask(api, 'portfolio');
  const newer = data.refresh();
  looks[2](true);
  await newer;
  looks[1](false); // the older look answers late
  await changed;
  assert.equal(data.mode, 'real');
  assert.equal(await asked, 'real');
});
