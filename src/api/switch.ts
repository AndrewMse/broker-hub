import type { Api } from './contract.ts';
import { NotAvailableError } from './errors.ts';

/**
 * Sample data or the owner's real data, for the whole app and never both.
 * With no saved account it is the sample; from the first one on, every answer is real.
 * If the accounts can't be read, that is a failure, not "no accounts".
 */
export type Mode = 'finding' | 'sample' | 'real' | 'failed';

export function createDataSwitch(hasAccounts: () => Promise<boolean>) {
  let mode: Mode = 'finding';
  let turn = 0;
  let latest: Promise<'sample' | 'real'> | undefined;
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((listener) => listener());
  const set = (next: Mode) => {
    if (next === mode) return;
    mode = next;
    tell();
  };

  function refresh(): Promise<'sample' | 'real'> {
    const mine = ++turn;
    latest = hasAccounts().then(
      (has) => {
        // A newer look is on its way: its answer is the one that counts
        if (mine !== turn) return latest!;
        const found = has ? 'real' : 'sample';
        set(found);
        return found;
      },
      (error) => {
        if (mine !== turn) return latest!;
        set('failed');
        throw error;
      },
    );
    return latest;
  }

  return {
    get mode() {
      return mode;
    },
    refresh,
    ready(): Promise<'sample' | 'real'> {
      if (mode === 'sample' || mode === 'real') return Promise.resolve(mode);
      return mode === 'finding' && latest ? latest : refresh();
    },
    /** Call after anything that saves, removes or replaces holdings. */
    async changed() {
      // The first account must not be met with one more sample answer
      if (mode === 'sample') set('finding');
      try {
        await refresh();
      } finally {
        tell();
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type DataSwitch = ReturnType<typeof createDataSwitch>;

/** One `Api` that picks the side for every call. What the real side lacks is "not available". */
export function routeApi(data: DataSwitch, sample: Api, real: () => Partial<Api>): Api {
  const routed = Object.keys(sample).map((name) => {
    const key = name as keyof Api;
    const call = async (...args: unknown[]) => {
      const side = (await data.ready()) === 'sample' ? sample : real();
      const answer = side[key] as ((...a: unknown[]) => Promise<unknown>) | undefined;
      if (!answer) throw new NotAvailableError();
      return answer(...args);
    };
    return [key, call];
  });
  return Object.fromEntries(routed) as Api;
}
