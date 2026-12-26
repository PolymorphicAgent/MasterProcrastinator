// A sliding-window rate limit (v1.8.0): at most `max` recorded timestamps per key in any `windowMs`. In memory only,
// with no timer: what has expired is dropped when something else is recorded. No side effects when imported.
//
// wait() asks and add() records, so a caller with two limits asks both before it records in either, with no await in
// between: a refused try is then recorded in neither. The keys (client addresses, device ids) go into a Map, so none of
// them can reach a prototype, and they are never written anywhere.

/**
 * @param {object} options
 *   max: how many are allowed per key in the window.
 *   windowMs: the window's length.
 *   now: () => milliseconds.
 */
export function createLimiter({ max, windowMs, now }) {
  const hits = new Map();

  // The timestamps that still count at `at`. One from the future (a clock set back) doesn't, so nobody is locked out.
  const live = (times, at) => times.filter((t) => at - t >= 0 && at - t < windowMs);

  return {
    /** 0 when one more is allowed, else the whole seconds until it is (at least 1). Changes nothing. */
    wait(key) {
      const at = now();
      const times = live(hits.get(key) ?? [], at);
      if (times.length < max) return 0;
      // One more is allowed when all but max - 1 of them have expired.
      times.sort((a, b) => a - b);
      return Math.max(1, Math.ceil((times[times.length - max] + windowMs - at) / 1000));
    },

    /** Record one for `key`, and drop every key that has no timestamp left. */
    add(key) {
      const at = now();
      for (const [other, times] of hits) {
        const kept = live(times, at);
        if (kept.length === 0) hits.delete(other);
        else hits.set(other, kept);
      }
      const times = hits.get(key);
      if (times) times.push(at);
      else hits.set(key, [at]);
    },

    /** Drop one key's entry. */
    forget(key) {
      hits.delete(key);
    },
  };
}
