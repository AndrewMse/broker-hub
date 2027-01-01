import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appChanged, checkEnded, checkStarted, covered, holdsLinks, startState, switched, unlocked, type LockState } from './state.ts';

const open = unlocked(startState(true, 'active'));
const away = (s: LockState, ms: number) => appChanged(appChanged(s, 'background', 1_000), 'active', 1_000 + ms);

test('a cold start is locked when the lock is on, and builds nothing yet', () => {
  assert.deepEqual([startState(true, 'active').locked, startState(true, 'active').opened], [true, false]);
  assert.deepEqual([startState(false, 'active').locked, startState(false, 'active').opened], [false, true]);
});

test('locks only after more than a minute in the background', () => {
  assert.equal(away(open, 59_000).locked, false);
  assert.equal(away(open, 60_000).locked, false);
  assert.equal(away(open, 60_001).locked, true);
  assert.equal(away(open, -5).locked, true);
  assert.equal(away(switched(open, false), 3_600_000).locked, false);
});

test('a second background event does not restart the minute', () => {
  let s = appChanged(open, 'background', 1_000);
  s = appChanged(s, 'inactive', 50_000);
  s = appChanged(s, 'background', 55_000);
  assert.equal(appChanged(s, 'active', 62_000).locked, true);
});

test('being inactive for a long time does not lock', () => {
  const s = appChanged(appChanged(open, 'inactive', 0), 'active', 3_600_000);
  assert.equal(s.locked, false);
});

test('stays locked until unlocked, then stays open', () => {
  const locked = away(open, 120_000);
  assert.equal(away(locked, 1).locked, true);
  assert.equal(locked.opened, true);
  assert.equal(unlocked(locked).locked, false);
});

test('covered whenever not in front, except during the phone’s own check', () => {
  assert.equal(covered(open), false);
  assert.equal(covered(appChanged(open, 'inactive', 0)), true);
  assert.equal(covered(appChanged(switched(open, false), 'background', 0)), true);
  const asking = appChanged(checkStarted(open), 'inactive', 0);
  assert.equal(covered(asking), false);
  // Leaving during the check is still covered
  assert.equal(covered(appChanged(asking, 'background', 0)), true);
  // The answer can come before the app is back in front
  const closing = checkEnded(asking);
  assert.equal(covered(closing), false);
  assert.equal(appChanged(closing, 'active', 1).check, 'none');
  assert.equal(checkEnded(checkStarted(open)).check, 'none');
});

test('links wait while locked or about to be', () => {
  assert.equal(holdsLinks(open, 0), false);
  assert.equal(holdsLinks(startState(true, 'active'), 0), true);
  const gone = appChanged(open, 'background', 1_000);
  assert.equal(holdsLinks(gone, 30_000), false);
  assert.equal(holdsLinks(gone, 90_000), true);
  assert.equal(holdsLinks(appChanged(switched(open, false), 'background', 0), 90_000), false);
});
