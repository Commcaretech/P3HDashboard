// Debounced commit for search boxes.
//
// The search inputs used to write every keystroke straight into the URL
// filter state (`router.replace` per keystroke). The navigation lagged
// behind fast typing, so the URL-driven input value overwrote what the
// user had just typed and characters were lost ("Kickboxing" arrived as
// "Kicking"). Typing now commits only the final value, after a short
// pause (or immediately on blur / Enter), so the full term reaches the
// filter while the search stays shareable through the URL.
export type CommitTimers = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};
const defaultTimers: CommitTimers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) =>
    globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};
export function createDebouncedCommit(
  delayMs: number,
  commit: (value: string) => void,
  timers: CommitTimers = defaultTimers,
) {
  let timer: unknown;
  let pending: string | undefined;
  let lastCommitted: string | undefined;
  const fire = () => {
    timer = undefined;
    if (pending !== undefined && pending !== lastCommitted) {
      lastCommitted = pending;
      commit(pending);
    }
    pending = undefined;
  };
  return {
    // A keystroke: remember the latest value, restart the timer.
    type(value: string) {
      pending = value;
      if (timer !== undefined) timers.clearTimeout(timer);
      timer = timers.setTimeout(fire, delayMs);
    },
    // Commit the latest value now (blur / Enter).
    flush() {
      if (timer !== undefined) {
        timers.clearTimeout(timer);
        timer = undefined;
      }
      fire();
    },
    // Drop a pending value without committing (filter reset, navigation).
    cancel() {
      if (timer !== undefined) {
        timers.clearTimeout(timer);
        timer = undefined;
      }
      pending = undefined;
    },
  };
}
