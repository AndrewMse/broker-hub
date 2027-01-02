import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { etoroAddress, etoroBase, etoroPaths } from './etoro/routes.ts';
import { ibkrAddress, ibkrBase, ibkrPaths } from './ibkr/routes.ts';

/** The app must stay unable to place an order. Adding an address has to be done here too. */
const src = join(import.meta.dirname, '..');
const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.ts$|fixtures/.test(f))
  .map((f) => ({ name: f.replaceAll('\\', '/'), text: readFileSync(join(src, f), 'utf8') }));

test('these are all the addresses', () => {
  assert.equal(etoroBase, 'https://public-api.etoro.com');
  assert.deepEqual(Object.values(etoroPaths), [
    '/api/v1/trading/info/real/pnl',
    '/api/v1/trading/info/trade/history',
    '/api/v1/market-data/instruments',
    '/api/v1/market-data/exchanges',
    '/api/v1/market-data/instrument-types',
    '/api/v2/trading/info/instrument-breakdown',
    '/api/v1/me',
  ]);
  assert.equal(ibkrBase, 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService/');
  assert.deepEqual([...ibkrPaths], ['SendRequest', 'GetStatement']);
  assert.equal(etoroAddress('history', { minDate: 'a&b' }), `${etoroBase}/api/v1/trading/info/trade/history?minDate=a%26b`);
  assert.equal(ibkrAddress('GetStatement', 'a&b', '1#2'), `${ibkrBase}GetStatement?t=a%26b&q=1%232&v=3`);
});

test('only the two route files name a broker’s server', () => {
  const naming = files.filter((f) => /etoro\.com\/api|public-api\.etoro|interactivebrokers\.com\/Account|ndcdyn|gdcdyn|api\.ibkr/i.test(f.text)).map((f) => f.name);
  assert.deepEqual(naming.sort(), ['brokers/etoro/routes.ts', 'brokers/ibkr/routes.ts']);
  assert.ok(files.every((f) => !/trading\/execution|market-open-orders|market-close-orders|limit-orders|iserver\/account/i.test(f.text)));
});

test('the connections can only read', () => {
  const mine = files.filter((f) => f.name.startsWith('brokers/'));
  assert.ok(mine.length > 8);
  for (const f of mine) {
    assert.ok(!/['"`](POST|PUT|PATCH|DELETE)['"`]|XMLHttpRequest|WebSocket/.test(f.text), f.name);
    // One place sends requests, always with GET
    if (f.name !== 'brokers/http.ts' && f.name !== 'brokers/index.ts') assert.ok(!/\bfetch\(url|method:/.test(f.text), f.name);
  }
  assert.match(mine.find((f) => f.name === 'brokers/http.ts')!.text, /method: 'GET'/);
});
