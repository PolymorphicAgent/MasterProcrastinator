// The update check (roadmap section 7 v1.7.0; the brief's item 3): is another build deployed than the one this page runs? One request of the site's own
// `version.json`, which sends nothing of the user's, and its verdict. No DOM, no storage: it writes nothing and knows no store.
//
//   const updates = createUpdates({ build });   the running page's `build` (src/version.js)
//   updates.check()     resolves to the verdict and never rejects; one at a time, a call during a check gets the same promise
//   updates.look()      the focus check: nothing within LOOK_MS of the start of the last check, else check()
//   updates.state()     { last: null | { at, verdict, build, killSW, gone }, failures }
//   updates.onChange(fn)   fn(state) after each check, before its promise resolves; returns the unsubscribe
//
// The verdicts: `same` or `different` for a well-formed answer (status ok, a JSON object that isn't an array, `version` a string that passes `isVersion`,
// `build` a string of 16 lower-case hex digits; other fields are ignored and only `build` is compared), `offline` (the browser says so: nothing is sent)
// and `failed` (everything else: rejected, timed out, not ok, not JSON, another shape). `version` and `build` never change shape (roadmap section 2.7):
// the open tabs of every later build read them. `failures` counts `failed` in a row: `same` and `different` reset it, `offline` leaves it.
//
// v1.7.1: `last` also says what the service worker's side needs (worker.js): `build` is a well-formed answer's, else null; `killSW` is true only for a
// well-formed answer that says exactly `true`; `gone` is true only for a 404. The verdicts don't change by them.
//
// The answer is untrusted: nothing else of it is kept, and nothing of it is shown. The request carries no cookie (`credentials: 'omit'`: a sibling site's
// cookie does not go along) and follows no redirect.

import { createBus } from '../core/bus.js';
import { isVersion } from '../core/semver.js';

/** One check's deadline, over the answer's body too. */
export const DEADLINE_MS = 10_000;
/** `look()` does nothing this soon after the start of the last check: going back and forth between windows sends at most one request a minute. */
export const LOOK_MS = 60_000;

const BUILD = /^[0-9a-f]{16}$/;

const wellFormed = (data) => data !== null && typeof data === 'object' && !Array.isArray(data)
  && typeof data.version === 'string' && isVersion(data.version)
  && typeof data.build === 'string' && BUILD.test(data.build);

export function createUpdates({ build } = {}) {
  if (typeof build !== 'string' || !BUILD.test(build)) throw new TypeError('createUpdates: build must be 16 lower-case hex digits');
  const bus = createBus(); // a listener that throws is reported from a timer and stops neither the others nor the verdict
  let last = null;
  let failures = 0;
  let running = null;
  let startedAt = null;

  const state = () => Object.freeze({ last, failures });

  const answerOf = (verdict, extra = {}) => ({ verdict, build: null, killSW: false, gone: false, ...extra });

  /** One request and what it says (a verdict and `last`'s other fields): never rejects, and leaves no timer. */
  async function ask() {
    if (navigator.onLine === false) return answerOf('offline');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEADLINE_MS);
    try {
      const res = await fetch('version.json', { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal });
      if (res.ok !== true) return answerOf('failed', { gone: res.status === 404 });
      const data = await res.json();
      if (!wellFormed(data)) return answerOf('failed');
      return answerOf(data.build === build ? 'same' : 'different', { build: data.build, killSW: data.killSW === true });
    } catch {
      return answerOf('failed');
    } finally {
      clearTimeout(timer);
    }
  }

  function check() {
    if (running !== null) return running;
    startedAt = Date.now();
    running = ask().then((answer) => {
      const { verdict } = answer;
      running = null;
      if (verdict === 'failed') failures += 1;
      else if (verdict !== 'offline') failures = 0;
      last = Object.freeze({ at: Date.now(), ...answer });
      bus.emit('change', state());
      return verdict;
    });
    return running;
  }

  function look() {
    // A clock set back would give a negative age: that is no recent check.
    const age = startedAt === null ? LOOK_MS : Date.now() - startedAt;
    if (age >= 0 && age < LOOK_MS) return;
    check();
  }

  function onChange(fn) {
    return bus.on('change', fn);
  }

  return Object.freeze({ check, look, state, onChange });
}
