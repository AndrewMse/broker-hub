import { whenOpen } from '@/lock/store';

/**
 * A link that arrives while the app is locked opens after unlocking. At a cold start no screen
 * exists until then, so the first link needs no waiting.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }) {
  return initial ? path : whenOpen().then(() => path);
}
