import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appChanged, checkEnded, checkStarted, covered, holdsLinks, startState, switched, unlocked, type LockState } from './state.ts';

const open = unlocked(startState(true, 'active'));
/** Both clocks agree, unless a test says otherwise. */
const at = (ms: number, steady = ms) => ({ wall: ms, steady });
const away = (s: LockState, ms: number) => appChanged(appChanged(s, 'background', at(1_000)), 'active', at(1_000 + ms));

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

test('setting the phone’s clock back does not avoid the minute', () => {
  const gone = appChanged(open, 'background', at(3_600_000, 1_000));
  // Two minutes later by the app's own clock, ten seconds later by the phone's
  const back = at(3_610_000, 121_000);
  assert.equal(holdsLinks(gone, back), true);
  assert.equal(appChanged(gone, 'active', back).locked, true);
  // The app's clock paused while the phone slept: the phone's clock still counts
  assert.equal(appChanged(gone, 'active', at(3_700_000, 2_000)).locked, true);
  assert.equal(appChanged(gone, 'active', at(3_610_000, 11_000)).locked, false);
});

test('a second background event does not restart the minute', () => {
  let s = appChanged(open, 'background', at(1_000));
  s = appChanged(s, 'inactive', at(50_000));
  s = appChanged(s, 'background', at(55_000));
  assert.equal(appChanged(s, 'active', at(62_000)).locked, true);
});

test('being inactive for a long time does not lock', () => {
  const s = appChanged(appChanged(open, 'inactive', at(0)), 'active', at(3_600_000));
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
  assert.equal(covered(appChanged(open, 'inactive', at(0))), true);
  assert.equal(covered(appChanged(switched(open, false), 'background', at(0))), true);
  const asking = appChanged(checkStarted(open), 'inactive', at(0));
  assert.equal(covered(asking), false);
  // Leaving during the check is still covered
  assert.equal(covered(appChanged(asking, 'background', at(0))), true);
  // The answer can come before the app is back in front
  const closing = checkEnded(asking);
  assert.equal(covered(closing), false);
  assert.equal(appChanged(closing, 'active', at(1)).check, 'none');
  assert.equal(checkEnded(checkStarted(open)).check, 'none');
});

test('links wait while locked or about to be', () => {
  assert.equal(holdsLinks(open, at(0)), false);
  assert.equal(holdsLinks(startState(true, 'active'), at(0)), true);
  const gone = appChanged(open, 'background', at(1_000));
  assert.equal(holdsLinks(gone, at(30_000)), false);
  assert.equal(holdsLinks(gone, at(90_000)), true);
  assert.equal(holdsLinks(appChanged(switched(open, false), 'background', at(0)), at(90_000)), false);
});
