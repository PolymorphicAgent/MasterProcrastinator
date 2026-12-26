// Access keys for reminders (v1.8.0): the MP_KEYS setting, the check of a submitted key, and the key tool behind
// --new-key. No side effects when imported.
//
// A key is 32 random bytes written as 43 base64url characters. MP_KEYS holds "label:hash" entries, commas between them,
// where the hash is the SHA-256 of that text (64 lower-case hex digits), optionally followed by ":budget". The server
// never holds a key, only its hash. An unsalted fast hash is safe only for keys like these, so a string of any other
// shape (a password of somebody's own choice) never matches.
//
// Nothing here logs, and no reason, usage line or error repeats what it was given: somebody will paste a raw key where
// a label or a hash belongs.

import crypto from 'node:crypto';

/** The shape of a key and of a device token: 32 bytes as base64url. */
export const SECRET_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export const LABEL = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
export const HASH = /^[0-9a-f]{64}$/;
const BUDGET = /^[1-9][0-9]{0,5}$/;

export const KEY_USAGE =
  'usage: node server/mp-server.mjs --new-key <label> (a label is 1 to 32 letters, digits, "_" or "-", and starts with a letter or digit)';

/** A new secret: 32 random bytes, base64url. */
export function newSecret() {
  return crypto.randomBytes(32).toString('base64url');
}

/** The SHA-256 of a string (of its text, never of the bytes it may encode), as lower-case hex. */
export function sha256Hex(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Parse MP_KEYS. Returns { ok: true, keys } (a Map: label to { label, hash, budget }, budget a number or null) or
 * { ok: false, reason }. The reason names the first bad entry by its number, never by its text.
 */
export function parseKeys(text) {
  const keys = new Map();
  const hashes = new Set();
  const entries = String(text).split(',');
  for (let i = 0; i < entries.length; i += 1) {
    const fields = entries[i].trim().split(':');
    const [label, hash, budget] = fields;
    const shaped =
      (fields.length === 2 || (fields.length === 3 && BUDGET.test(budget))) && LABEL.test(label) && HASH.test(hash);
    if (!shaped) return { ok: false, reason: `MP_KEYS entry ${i + 1} is not label:sha256 or label:sha256:budget` };
    if (keys.has(label) || hashes.has(hash)) return { ok: false, reason: `MP_KEYS entry ${i + 1} repeats a label or a key` };
    keys.set(label, { label, hash, budget: budget === undefined ? null : Number(budget) });
    hashes.add(hash);
  }
  return { ok: true, keys };
}

/**
 * The entry of `keys` (parseKeys' Map) whose key is `submitted`, else null. Every call compares with every entry, in
 * constant time each and without stopping at a match, whatever the shape of `submitted`.
 */
export function matchKey(keys, submitted) {
  const text = typeof submitted === 'string' ? submitted : '';
  const digest = crypto.createHash('sha256').update(text, 'utf8').digest();
  let found = null;
  for (const entry of keys.values()) {
    if (crypto.timingSafeEqual(digest, Buffer.from(entry.hash, 'hex'))) found = entry;
  }
  return SECRET_SHAPE.test(text) ? found : null;
}

/**
 * The key tool (mp-server.mjs --new-key <label> [args...]). Prints a new key and its MP_KEYS entry and returns 0; a bad
 * label or any argument after it prints one fixed usage line and returns 2. It writes no file and reads no variable: the
 * environment object it is given is not used.
 */
export function runNewKey(label, { stdout, stderr, args = [] }) {
  if (typeof label !== 'string' || !LABEL.test(label) || args.length > 0) {
    stderr.write(`${KEY_USAGE}\n`);
    return 2;
  }
  const key = newSecret();
  stdout.write(
    `Access key for "${label}" (shown only now, so save it):\n${key}\n` +
      `Add this entry to MP_KEYS (entries are separated by commas):\n${label}:${sha256Hex(key)}\n`,
  );
  return 0;
}
