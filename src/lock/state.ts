/** When the app is locked and covered. Times are passed in, in milliseconds. */
export const lockAfterMs = 60_000;

/** One instant on two clocks. */
export interface Moment {
  /** The phone's time, which its owner can change. */
  wall: number;
  /** A clock that only goes forward, from `performance.now()`. It may pause while the phone sleeps. */
  steady: number;
}

export type AppStatus = 'active' | 'inactive' | 'background';

export interface LockState {
  /** The owner asked for the lock. */
  on: boolean;
  locked: boolean;
  /** Open at least once since the app started. Until then no screen with figures is built. */
  opened: boolean;
  app: AppStatus;
  /** When the app went to the background, until it's back. */
  awayAt: Moment | null;
  /** The phone is checking who it is: 'closing' once it has answered but the app isn't in front again yet. */
  check: 'none' | 'asking' | 'closing';
}

export const startState = (on: boolean, app: AppStatus): LockState => ({ on, locked: on, opened: !on, app, awayAt: null, check: 'none' });

/**
 * Either clock saying more than a minute is enough, and so is the phone's time going backwards.
 * What remains: if `steady` paused while the phone slept, someone who also sets the clock back, by
 * less than the time away, gets in without a check after under a minute awake. Closing the app
 * still locks it.
 */
const tooLong = (since: Moment, now: Moment) =>
  now.wall < since.wall || now.wall - since.wall > lockAfterMs || now.steady - since.steady > lockAfterMs;

const staleness = (s: LockState, now: Moment) => s.on && s.awayAt !== null && tooLong(s.awayAt, now);

export function appChanged(s: LockState, app: AppStatus, now: Moment): LockState {
  const check = s.check === 'closing' && app !== 'inactive' ? 'none' : s.check;
  if (app === 'background') return { ...s, app, check, awayAt: s.awayAt ?? now };
  // 'inactive' is also the system's own sheets: it never locks
  if (app === 'inactive') return { ...s, app, check };
  return { ...s, app, check, locked: s.locked || staleness(s, now), awayAt: null };
}

export const unlocked = (s: LockState): LockState => ({ ...s, locked: false, opened: true });

export const switched = (s: LockState, on: boolean): LockState => ({ ...s, on, locked: false, opened: true });

export const checkStarted = (s: LockState): LockState => ({ ...s, check: 'asking' });

export const checkEnded = (s: LockState): LockState => ({ ...s, check: s.app === 'inactive' ? 'closing' : 'none' });

/** A link waits while the app is locked, or is about to be: it can arrive before the app is back in front. */
export const holdsLinks = (s: LockState, now: Moment) => s.locked || staleness(s, now);

/** Whether to hide the content, so the app switcher shows no figures. The phone's own check doesn't need it. */
export const covered = (s: LockState) => s.app === 'background' || (s.app === 'inactive' && s.check === 'none');
