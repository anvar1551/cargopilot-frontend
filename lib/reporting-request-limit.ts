// One page can have two sections plus an on-demand detail. Bound actual reads, including refresh.
let active = 0;
const waiters: Array<() => void> = [];
export async function limited<T>(
  signal: AbortSignal,
  run: () => Promise<T>,
): Promise<T> {
  await new Promise<void>((resolve, reject) => {
    const next = () => {
      signal.removeEventListener("abort", abort);
      active++;
      resolve();
    };
    const abort = () => {
      const i = waiters.indexOf(next);
      if (i >= 0) waiters.splice(i, 1);
      reject(new DOMException("Aborted", "AbortError"));
    };
    if (signal.aborted)
      return reject(new DOMException("Aborted", "AbortError"));
    if (active < 2) next();
    else {
      waiters.push(next);
      signal.addEventListener("abort", abort, { once: true });
    }
  });
  try {
    if (signal.aborted) throw new DOMException("Aborted", "AbortError");
    return await run();
  } finally {
    active--;
    waiters.shift()?.();
  }
}
