import { changed, connections, standInSwitch } from '@/book/current';
import { recordToday } from '@/book/record';
import { runner } from '@/lib/run';
import { isDue } from './connections';
import { states } from '.';
import type { Connected } from './types';

/** Refreshing by itself: on opening and on returning, and while open when enough time has passed. */
async function refreshIfDue(broker: Connected) {
  // Asking also clears a key left over from a deleted app
  if (!(await connections.status(broker)).connected) return;
  if (!isDue(broker, await states.get(broker), Date.now())) return;
  const outcome = await connections.refresh(broker);
  // A save tells the screens by itself; a failure has to be told
  if (!outcome.ok) await changed();
  await recordToday();
}

const start = () => {
  if (standInSwitch.on()) return;
  for (const broker of ['ibkr', 'etoro'] as const) {
    // Not waited for: a report can take a minute, and overlapping runs share one refresh
    refreshIfDue(broker).catch(() => console.warn(`${broker} could not be refreshed.`));
  }
};

runner.register({ name: 'connections', open: start, return: start, minute: start });
