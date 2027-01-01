import { createQueue } from './queue.ts';

/**
 * Everything that happens on opening the app, on coming back to it and every minute.
 * Runs never overlap, and one failing task doesn't stop the others.
 * A task that never finishes would hold up the rest, so give every request a time limit.
 */
export type Moment = 'open' | 'return' | 'minute';

export interface RunnerTask {
  name: string;
  open?: () => unknown;
  return?: () => unknown;
  minute?: () => unknown;
}

export function createRunner(report: (task: string, error: unknown) => void) {
  const queue = createQueue();
  const tasks = new Map<string, RunnerTask>();
  const waiting = new Map<Moment, Promise<void>>();

  return {
    /** Registering the same name again replaces it, so reloading a file doesn't double its work. */
    register(task: RunnerTask) {
      tasks.set(task.name, task);
    },

    run(moment: Moment): Promise<void> {
      // A run already waiting its turn covers this one, so slow work can't pile up
      const already = waiting.get(moment);
      if (already) return already;
      const next = queue(async () => {
        waiting.delete(moment);
        for (const task of tasks.values()) {
          try {
            await task[moment]?.();
          } catch (error) {
            report(task.name, error);
          }
        }
      });
      waiting.set(moment, next);
      return next;
    },
  };
}
