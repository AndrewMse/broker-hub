import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { lockSetting, type ValueStore } from './saved';
import { appChanged, checkEnded, checkStarted, holdsLinks, startState, switched, unlocked, type AppStatus, type LockState, type Moment } from './state';

/**
 * In the Keychain, outside the app's data, so it's never part of a copy and stays on this phone.
 * Readable after the first unlock, so a start in the background can read it.
 */
function phoneStore(): ValueStore | null {
  if (Platform.OS === 'web') return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loaded lazily so the web bundle never evaluates it
  const secure = require('expo-secure-store') as typeof import('expo-secure-store');
  const options = { keychainAccessible: secure.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  return { getItem: () => secure.getItem('lock', options), setItem: (value) => secure.setItem('lock', value, options) };
}

const setting = lockSetting(phoneStore);
const status = (value: string | null): AppStatus => (value === 'background' || value === 'inactive' ? value : 'active');
const now = (): Moment => ({ wall: Date.now(), steady: performance.now() });

// An unreadable choice locks too
let state = startState(setting.read() !== 'off', status(AppState.currentState));
const listeners = new Set<() => void>();
let waiting: (() => void)[] = [];

function set(next: LockState) {
  state = next;
  listeners.forEach((l) => l());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useLock = () => useSyncExternalStore(subscribe, () => state, () => state);

AppState.addEventListener('change', (next) => set(appChanged(state, status(next), now())));

export function unlock() {
  setting.repair();
  set(unlocked(state));
}
export const startCheck = () => set(checkStarted(state));
export const endCheck = () => set(checkEnded(state));

/** False if the phone didn't keep the choice. */
export function saveLock(on: boolean): boolean {
  if (!setting.save(on)) return false;
  set(switched(state, on));
  return true;
}

/** Resolves once a link may be opened: at once, or after unlocking. */
export function whenOpen(): Promise<void> {
  if (!holdsLinks(state, now())) return Promise.resolve();
  return new Promise((resolve) => waiting.push(resolve));
}

/** Called once the screens are there to receive them. */
export function releaseLinks() {
  if (state.awayAt !== null || state.locked) return;
  const ready = waiting;
  waiting = [];
  ready.forEach((resolve) => resolve());
}
