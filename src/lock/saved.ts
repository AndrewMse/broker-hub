/** How the choice to lock is kept, without the phone. `store.ts` plugs in the phone’s secure storage. */
export interface ValueStore {
  /** Null when never set. Throws when it can't be read. */
  getItem(): string | null;
  setItem(value: string): void;
}

export type Saved = 'on' | 'off' | 'unreadable';

/** `store` gives null where there is nowhere to keep it, and so no lock. */
export function lockSetting(store: () => ValueStore | null) {
  let last: Saved = 'off';

  const load = (): Saved => {
    try {
      const kept = store();
      if (!kept) return 'off';
      const value = kept.getItem();
      // Anything unexpected keeps the app locked
      return value === null ? 'off' : value === 'on' || value === 'off' ? value : 'unreadable';
    } catch {
      return 'unreadable';
    }
  };

  /** False if the phone didn't keep the choice. */
  const save = (on: boolean): boolean => {
    const value = on ? 'on' : 'off';
    try {
      const kept = store();
      if (!kept) return false;
      kept.setItem(value);
      return kept.getItem() === value;
    } catch {
      return false;
    }
  };

  return {
    read: () => (last = load()),
    save,
    /** After unlocking: an unreadable choice is saved again, as on. */
    repair() {
      if (last === 'unreadable' && save(true)) last = 'on';
    },
  };
}
