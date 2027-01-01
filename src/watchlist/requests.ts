/** Space out request starts and bound the number waiting on Yahoo at once. */
export function paceRequests(gap = 200, limit = 4) {
  let running = 0;
  let waiting = false;
  const queued: (() => void)[] = [];

  function startNext() {
    if (waiting || running >= limit || !queued.length) return;
    waiting = true;
    setTimeout(() => {
      waiting = false;
      startNext();
    }, gap);
    running++;
    queued.shift()!();
  }

  return <T>(task: () => Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    queued.push(() => {
      Promise.resolve().then(task).then(resolve, reject).finally(() => {
        running--;
        startNext();
      });
    });
    startNext();
  });
}

export const askYahoo = paceRequests();
export const priceKeepMs = 5 * 60_000;
