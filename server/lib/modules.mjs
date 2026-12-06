// The optional module hook (v1.1.5, brief item 10): server/routes/reminders.mjs, which v1.8 adds. No side effects when
// imported. mp-server.mjs calls loadReminders() once, before it listens, and gives the result to createMpServer.
//
//   routes/reminders.mjs exports  async mountReminders(env) -> { handler(req, res), close(), state }
//   state is 'off', 'on' or 'misconfigured' (a property or a getter, read on every request): the routes under
//   /api/reminders answer only while it is 'on', and /api/health reports it.
//
// Failure never takes the site down. A missing file is no module ('off'). An import that throws, a mountReminders that
// throws, or a result without a handler and a close function is 'misconfigured', with one generic line on stderr
// (`mp-server: reminders module failed to load (<code or name>)`: never the message). A mountReminders that has not
// settled within `timeoutMs` (5 s) counts as misconfigured and the server listens anyway; if it resolves later its
// close() is called at once and the result dropped, a late rejection is ignored and a late close() that throws or
// rejects is caught: nothing may end as an unhandled rejection, which would stop Node 24.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { errorLabel } from './log.mjs';

export const MOUNT_TIMEOUT_MS = 5000;
export const MODULE_STATES = Object.freeze(['off', 'on', 'misconfigured']);

/**
 * The state of a mounted module, read now: 'off' when there is none; anything but 'off', 'on' or 'misconfigured', or a
 * getter that throws, counts as 'misconfigured'.
 */
export function readState(mounted) {
  if (!mounted) return 'off';
  try {
    const state = mounted.state;
    return MODULE_STATES.includes(state) ? state : 'misconfigured';
  } catch {
    return 'misconfigured';
  }
}

function closeQuietly(result) {
  try {
    if (typeof result?.close !== 'function') return;
    const r = result.close();
    if (r && typeof r.then === 'function') r.then(undefined, () => {});
  } catch {
    // a late close() that throws is dropped
  }
}

/**
 * Find, import and mount the module at `url` (a file URL).
 * Returns { mounted, close }: `mounted` is null (no module), { state: 'misconfigured' } (it failed) or what mountReminders
 * returned; `close` is a function for shutdown, or null when nothing was mounted.
 */
export async function loadReminders({ url, env = process.env, timeoutMs = MOUNT_TIMEOUT_MS, log = (line) => console.error(line) }) {
  const failed = (err) => {
    log(`mp-server: reminders module failed to load (${errorLabel(err, 'Error')})`);
    return { mounted: { state: 'misconfigured' }, close: null };
  };

  try {
    await fs.promises.stat(fileURLToPath(url));
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return { mounted: null, close: null };
    return failed(err);
  }

  let mod;
  try {
    mod = await import(url.href);
  } catch (err) {
    return failed(err);
  }
  if (typeof mod?.mountReminders !== 'function') return failed(new TypeError('mountReminders is not exported'));

  let timedOut = false;
  // async wrapper: a mountReminders that throws before it returns a promise is a rejection like any other.
  const pending = (async () => mod.mountReminders(env))();
  pending.then(
    (late) => {
      if (timedOut) closeQuietly(late);
    },
    () => {},
  );
  let timer;
  const outcome = await new Promise((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve({ error: Object.assign(new Error('mount timed out'), { code: 'ETIMEDOUT' }) });
    }, timeoutMs);
    pending.then(
      (value) => resolve({ value }),
      (error) => resolve({ error }),
    );
  });
  clearTimeout(timer);
  if ('error' in outcome) return failed(outcome.error);
  const mounted = outcome.value;
  if (!mounted || typeof mounted.handler !== 'function' || typeof mounted.close !== 'function') {
    return failed(new TypeError('mountReminders returned no handler and close'));
  }
  return { mounted, close: () => mounted.close() };
}
