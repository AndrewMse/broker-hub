import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkResult, methodName, switchLabel, unlockLabel } from './words.ts';

const phone = { platform: 'ios', expoGo: false, level: 3, types: [2] };

test('uses the phone’s own name for its check', () => {
  assert.equal(methodName(phone), 'Face ID');
  assert.equal(methodName({ ...phone, types: [1] }), 'Touch ID');
  assert.equal(methodName({ ...phone, level: 1 }), 'passcode');
  assert.equal(methodName({ ...phone, expoGo: true }), 'passcode');
  assert.equal(methodName({ ...phone, expoGo: true, types: [1] }), 'Touch ID');
  assert.equal(methodName({ ...phone, platform: 'android' }), 'passcode');
  assert.equal(switchLabel('Face ID'), 'Ask for Face ID when the app opens');
  assert.equal(switchLabel('passcode'), 'Ask for your passcode when the app opens');
  assert.equal(unlockLabel('passcode'), 'Unlock with passcode');
});

test('only a success opens', () => {
  assert.equal(checkResult({ success: true }), 'ok');
  assert.equal(checkResult({ success: false, error: 'passcode_not_set' }), 'no-passcode');
  assert.equal(checkResult({ success: false, error: 'user_cancel' }), 'cancelled');
  assert.equal(checkResult({ success: false, error: 'authentication_failed' }), 'failed');
  assert.equal(checkResult({ success: false }), 'failed');
});
