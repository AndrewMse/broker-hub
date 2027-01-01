import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Connected, ConnectProblem } from '../brokers/types.ts';
import { canTestCredentials, describeConnectProblem, normalizeCredentials, sameCredentials } from './connect-problems.ts';

const allProblems: ConnectProblem[] = ['offline', 'badKey', 'expiredKey', 'notAllowed', 'busy', 'notReady', 'incomplete'];
const brokers: Connected[] = ['ibkr', 'etoro'];

test('each ConnectProblem has its own distinct plain message and next step per broker', () => {
  for (const broker of brokers) {
    const titles = new Set<string>();
    for (const problem of allProblems) {
      const msg = describeConnectProblem(broker, problem);
      assert.ok(msg.title.length > 10, `${broker}:${problem} title`);
      assert.ok(msg.nextStep.length > 10, `${broker}:${problem} nextStep`);
      titles.add(msg.title);
    }
    assert.equal(titles.size, allProblems.length, `distinct titles for ${broker}`);
  }
});

test('Connect stays locked until Test succeeds for the exact current credentials', () => {
  assert.equal(canTestCredentials({ broker: 'ibkr', queryNumber: ' ', token: 'secret' }), false);
  assert.equal(canTestCredentials({ broker: 'ibkr', queryNumber: '123', token: ' ' }), false);
  assert.equal(canTestCredentials({ broker: 'ibkr', queryNumber: '123', token: 'secret' }), true);

  // eToro public key is optional
  assert.equal(canTestCredentials({ broker: 'etoro', userKey: ' ', publicKey: null }), false);
  assert.equal(canTestCredentials({ broker: 'etoro', userKey: 'user-1', publicKey: '  ' }), true);
  assert.deepEqual(normalizeCredentials({ broker: 'etoro', userKey: ' user-1 ', publicKey: '   ' }), {
    broker: 'etoro',
    userKey: 'user-1',
    publicKey: null,
  });

  const tested = normalizeCredentials({ broker: 'ibkr', queryNumber: '101', token: 'tok-a' });
  assert.equal(sameCredentials(tested, { broker: 'ibkr', queryNumber: ' 101 ', token: 'tok-a' }), true);
  assert.equal(sameCredentials(tested, { broker: 'ibkr', queryNumber: '102', token: 'tok-a' }), false);
  assert.equal(sameCredentials(tested, { broker: 'ibkr', queryNumber: '101', token: 'tok-b' }), false);
});
