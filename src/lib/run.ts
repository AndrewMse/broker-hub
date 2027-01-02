import { createRunner } from './runner';

/**
 * The one runner. Register at the top of a module that `tasks.ts` imports.
 * Only the task's name and the kind of error are logged: a message can carry a web address with a key in it.
 */
export const runner = createRunner((task, error) => {
  console.warn(`Task "${task}" failed (${error instanceof Error ? error.name : typeof error})`);
});
