import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { storage } from '@/lib/storage';
import { appChanged, checkEnded, checkStarted, holdsLinks, startState, switched, unlocked, type AppStatus, type LockState } from './state';

// Its own key, outside the app's data, so it's never part of a copy
const key = 'lock';

const status = (value: string | null): AppStatus => (value === 'background' || value === 'inactive' ? value : 'active');

let state = startState(storage.get(key) === 'on', status(AppState.currentState));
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

AppState.addEventListener('change', (next) => set(appChanged(state, status(next), Date.now())));

export const unlock = () => set(unlocked(state));
export const startCheck = () => set(checkStarted(state));
export const endCheck = () => set(checkEnded(state));

/** False if the phone didn't keep the choice. */
export function saveLock(on: boolean): boolean {
  storage.set(key, on ? 'on' : 'off');
  if (storage.get(key) !== (on ? 'on' : 'off')) return false;
  set(switched(state, on));
  return true;
}

/** Resolves once a link may be opened: at once, or after unlocking. */
export function whenOpen(): Promise<void> {
  if (!holdsLinks(state, Date.now())) return Promise.resolve();
  return new Promise((resolve) => waiting.push(resolve));
}

/** Called once the screens are there to receive them. */
export function releaseLinks() {
  if (state.awayAt !== null || state.locked) return;
  const ready = waiting;
  waiting = [];
  ready.forEach((resolve) => resolve());
}
