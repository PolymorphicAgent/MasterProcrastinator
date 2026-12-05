// Playwright global setup: make sure the server on the port serves THIS worktree, and fail fast, with a clear message,
// if it doesn't (another checkout's server, or something else entirely, listening on MP_PORT).
// The webServer is started before this runs, so the check is against the server the tests are about to use.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function canonical(p) {
  let real = p;
  try {
    real = fs.realpathSync.native(p);
  } catch {
    // keep the path as given
  }
  real = path.resolve(real);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/**
 * Fetch `baseURL` and compare its X-MP-Root header with `expectedRoot`. Throws an Error with a clear message when the
 * header is missing, or names another folder. Exported for tests/server/global-setup.test.js.
 */
export async function verifyServerRoot(baseURL, expectedRoot = REPO_ROOT) {
  let res;
  try {
    res = await fetch(`${baseURL}/`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  } catch (err) {
    throw new Error(`Global setup: cannot reach the test server at ${baseURL} (${err.message}).`);
  }
  const header = res.headers.get('x-mp-root');
  if (!header) {
    throw new Error(
      `Global setup: the server at ${baseURL} sent no X-MP-Root header, so it is not \`mp-server --dev\` from this ` +
        `checkout. Expected it to serve ${expectedRoot}. Is another program listening on that port? Set MP_PORT to a free port.`,
    );
  }
  let served;
  try {
    served = decodeURIComponent(header);
  } catch {
    served = header;
  }
  if (canonical(served) !== canonical(expectedRoot)) {
    throw new Error(
      `Global setup: the server at ${baseURL} serves another tree.\n  it serves: ${served}\n  expected:  ${expectedRoot}\n` +
        'The tests would run against the wrong code. Stop that server, or set MP_PORT to a free port.',
    );
  }
}

export default async function globalSetup(config) {
  const baseURL = config.projects[0]?.use?.baseURL;
  if (!baseURL) throw new Error('Global setup: the Playwright config has no baseURL.');
  await verifyServerRoot(baseURL);
}
