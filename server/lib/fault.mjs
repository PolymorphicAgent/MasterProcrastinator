// /__dev/fault: dev-only switches that change the server's behaviour where page.route() can't reach, e.g. behind a service
// worker (roadmap §6, brief item 9). Not imported by anything that runs in production: create-server.mjs builds the state
// only with --dev, and without it /__dev/... is no route at all.
//
// Protocol (frozen: later versions add rows, never change this):
//   POST /__dev/fault with exactly one `X-MP-Dev: 1` header and a JSON body of at most 1 KiB: {"mode": "<name>", "on": true|false}
//   204 on success; 403 without the header (or with it twice, or with another value); 400 for a bad body or an unknown mode;
//   405 with `Allow: POST` for any other method. It never sends Access-Control-* headers, so a preflight (an OPTIONS, which is a
//   405) fails: a cross-site page can't send the custom header without one. State is per server process, in memory: a restart
//   clears it.
//
// The modes are the table FAULT_MODES; a row is { name, swScript? }. At /sw.js the server serves the swScript of the first
// ACTIVE row that has one, in table order (create-server.mjs, step 8). v1.1.5's first row is `dummy-sw`; v1.3.9 adds
// `v1-missing` (no worker: while it is on, a request under /v1/ is answered as a missing file, create-server.mjs, step 6b).
// v1.7.1 adds the four rows of the service worker's tests, each with a fixed target (create-server.mjs, steps 8 and 9):
//   sw-404          /sw.js is a 404 (it wins over a fault's worker)
//   precache-mixed  /ABOUT.md with a query `b=` (the worker's install) has one line more
//   precache-fail   /ABOUT.md with a query `b=` is a 503 (it wins over precache-mixed)
//   beacon          / and /index.html carry Cloudflare's analytics tag, as the edge adds it
// v1.7.2 adds `tombstone`: the built-in tombstone (tombstone.mjs) in place of the site's own sw.js, to retire a worker of a build
// that has one.

import { TOMBSTONE_JS } from './tombstone.mjs';

/**
 * The worker `dummy-sw` serves at /sw.js: it only skips waiting, and like the tombstone it never claims, so a page it
 * controls is one that was loaded after the registration. It adds no fetch listener. Its bytes differ from the tombstone's,
 * so the content-hash ETag differs and an update check never sees a 304 when the switch goes off.
 */
export const DUMMY_SW_JS = `// Master Procrastinator dev fault worker (dummy-sw): the stand-in the sw tests register before the tombstone replaces it.
self.addEventListener('install', function () {
  self.skipWaiting();
});
`;

/** The line `precache-mixed` adds. */
export const MIXED_LINE = 'A line more: the dev fault precache-mixed.\n';

/** The tag `beacon` adds, in the shape of the one Cloudflare Web Analytics injects. The app's policy never lets it load. */
export const BEACON_SAMPLE = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js/vdevfault" data-cf-beacon=\'{"token":"dev-fault"}\' crossorigin="anonymous"></script>';

/** An index.html with the tag and a line break before </body> (or at the end of a text without one). */
export function withBeacon(html) {
  const at = html.lastIndexOf('</body>');
  const end = at === -1 ? html.length : at;
  return `${html.slice(0, end)}${BEACON_SAMPLE}\n${html.slice(end)}`;
}

/** Does this query (without its "?") carry `b=`, as the worker's install asks? */
export function hasBuildQuery(query) {
  return new URLSearchParams(query).has('b');
}

/** The fault modes. Frozen; a version that adds one edits this table (and says so in its brief). */
export const FAULT_MODES = Object.freeze([
  Object.freeze({ name: 'dummy-sw', swScript: DUMMY_SW_JS }),
  Object.freeze({ name: 'tombstone', swScript: TOMBSTONE_JS }),
  Object.freeze({ name: 'v1-missing' }),
  Object.freeze({ name: 'sw-404' }),
  Object.freeze({ name: 'precache-mixed' }),
  Object.freeze({ name: 'precache-fail' }),
  Object.freeze({ name: 'beacon' }),
].map((m) => Object.freeze(m)));

/** The largest request body /__dev/fault reads. */
export const FAULT_BODY_LIMIT = 1024;

/** State of the switches of one server: which modes are on. `modes` is the table (a test may pass its own). */
export function createFaultState(modes = FAULT_MODES) {
  const on = new Set();
  const row = (name) => modes.find((m) => m.name === name);
  return {
    has: (name) => typeof name === 'string' && row(name) !== undefined,
    isOn: (name) => on.has(name),
    set(name, value) {
      if (row(name) === undefined) return false;
      if (value) on.add(name);
      else on.delete(name);
      return true;
    },
    /** The worker source /sw.js serves instead of the real file: the first active row with a swScript, in table order; else null. */
    swScript() {
      for (const m of modes) if (on.has(m.name) && typeof m.swScript === 'string') return m.swScript;
      return null;
    },
    /** Names of the modes that are on, in table order. */
    active: () => modes.filter((m) => on.has(m.name)).map((m) => m.name),
  };
}

/** Is this the one `X-MP-Dev: 1` header the route needs? (Exactly one such header, whatever its spelling, with the value 1.) */
export function hasDevHeader(rawHeaders) {
  const values = [];
  for (let i = 0; i + 1 < rawHeaders.length; i += 2) {
    if (rawHeaders[i].toLowerCase() === 'x-mp-dev') values.push(rawHeaders[i + 1]);
  }
  return values.length === 1 && values[0].trim() === '1';
}

/** Read at most `limit` bytes of a request body. Resolves a Buffer, or null when the body is longer than that. */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk) => {
      if (over) return;
      size += chunk.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    // The client left before the end of its body: not an error of ours (the caller's catch sees ECONNRESET and prints nothing).
    req.on('close', () => reject(Object.assign(new Error('closed'), { code: 'ECONNRESET' })));
  });
}

/** What a body means: { ok: true, mode, on } or { ok: false }. Extra keys are ignored. */
export function parseFaultBody(buffer) {
  let value;
  try {
    value = JSON.parse(buffer.toString('utf8'));
  } catch {
    return { ok: false };
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ok: false };
  if (typeof value.mode !== 'string' || typeof value.on !== 'boolean') return { ok: false };
  return { ok: true, mode: value.mode, on: value.on };
}

/**
 * Answer one request to /__dev/fault (the caller has matched the path; request order step 3, before the method check of
 * step 5). Applies the change to `state`. Resolves { status, headers } for create-server to send: 204 has no body, the others
 * carry the server's fixed text.
 */
export async function handleFault(req, state) {
  if (req.method !== 'POST') return { status: 405, headers: { Allow: 'POST' }, message: 'Method not allowed' };
  if (!hasDevHeader(req.rawHeaders)) return { status: 403, headers: {}, message: 'Forbidden' };
  const body = await readBody(req, FAULT_BODY_LIMIT);
  // A body that is too long is not read to the end: the connection is closed after the answer.
  if (body === null) return { status: 400, headers: { Connection: 'close' }, message: 'Bad request' };
  const parsed = parseFaultBody(body);
  if (!parsed.ok || !state.has(parsed.mode)) return { status: 400, headers: {}, message: 'Bad request' };
  state.set(parsed.mode, parsed.on);
  return { status: 204, headers: {}, message: null };
}
