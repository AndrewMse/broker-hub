import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRunner } from './runner.ts';

const pause = () => new Promise((r) => setTimeout(r, 5));

test('runs never overlap and a failing task does not stop the others', async () => {
  const log: string[] = [];
  const failed: string[] = [];
  const runner = createRunner((task) => failed.push(task));
  runner.register({
    name: 'broken',
    open: () => {
      throw new Error('no');
    },
  });
  runner.register({
    name: 'slow',
    open: async () => {
      log.push('open starts');
      await pause();
      log.push('open ends');
    },
    minute: () => log.push('minute'),
  });
  await Promise.all([runner.run('open'), runner.run('minute')]);
  assert.deepEqual(log, ['open starts', 'open ends', 'minute']);
  assert.deepEqual(failed, ['broken']);
});

test('a run already waiting is not queued twice', async () => {
  let count = 0;
  const runner = createRunner(() => {});
  runner.register({
    name: 'count',
    minute: async () => {
      await pause();
      count += 1;
    },
  });
  const first = runner.run('minute');
  await Promise.resolve();
  await Promise.resolve();
  await Promise.all([first, runner.run('minute'), runner.run('minute'), runner.run('minute')]);
  assert.equal(count, 2);
});
