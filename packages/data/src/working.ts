// What "working" means, once: an app is working from its first command until WORKING_MS after its
// last one, or until it disconnects or agents are paused. The clients store (the Agents page) and
// the agent watch (the toolbar, its popover and the collection mark) both start an app's timer
// here, so they cannot disagree about it.

/** How long an app still counts as working after its last command. */
export const WORKING_MS = 5000;

/** Time for the stores: tests and stories pass their own. */
export interface AgentClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: AgentClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/**
 * Starts an app's timer, or restarts it when it already runs; `end` is called `ms` after the last
 * call. Returns true when the app was not working before (its first command).
 */
export function markWorking<K>(
  timers: Map<K, unknown>,
  clock: AgentClock,
  id: K,
  ms: number,
  end: () => void,
): boolean {
  const old = timers.get(id);
  if (old !== undefined) clock.clearTimeout(old);
  timers.set(id, clock.setTimeout(end, ms));
  return old === undefined;
}
