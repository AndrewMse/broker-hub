import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertAction } from './alert-rules.ts';

test('sample holdings never get a notification, whatever the settings', () => {
  assert.equal(alertAction('sample', true, true), 'cancel');
  assert.equal(alertAction('sample', false, false), 'cancel');
});

test('real holdings are scheduled only once their data is here', () => {
  assert.equal(alertAction('real', true, true), 'schedule');
  assert.equal(alertAction('real', true, false), 'wait');
  assert.equal(alertAction('real', false, true), 'cancel');
  assert.equal(alertAction('finding', true, true), 'wait');
});
