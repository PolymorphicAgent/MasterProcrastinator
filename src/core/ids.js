// src/core/ids.js (v1.2.1, roadmap §4.1, §4.2, §4.8): file ids and task ids, and the one test for "is this a file id".
//
// What it is: pure functions. `isFileId` is classic's test exactly (`js/store.js`), `randomBase36` is classic's
// rejection rule over `crypto.getRandomValues`, `newFileId` makes classic 1.1's `f_` + 12 characters, `newTaskId` the
// `t_` + 12 characters of a task (the format §4.2 keeps; classic finds a task by any string id, so the length doesn't
// matter to it).
//
// What it must never do: use Math.random, touch the DOM or storage, log, or accept a string as a file id that classic
// would not (`f_ABC`, `f_a_b`, a backup's `b_...`, a trailing newline).

export const FILE_ID_RE = /^f_[a-z0-9]+$/;

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const MAX_REFILLS = 10000;

/** A file id: `f_` and one or more of [a-z0-9] (§4.8, frozen). Anything else, a non-string included, is not one. */
export function isFileId(v) {
  return typeof v === 'string' && FILE_ID_RE.test(v);
}

/**
 * `length` characters of a-z0-9. A byte of 252 or more is skipped (252 = 7 * 36: the rest would favour the first
 * characters), 16 bytes are drawn at a time. `fill(bytes)` fills a Uint8Array in place (the default is
 * `crypto.getRandomValues`, looked up at the call).
 */
export function randomBase36(length, fill = (a) => crypto.getRandomValues(a)) {
  if (!Number.isSafeInteger(length) || length < 0) throw new TypeError('randomBase36: length must be a non-negative integer');
  if (typeof fill !== 'function') throw new TypeError('randomBase36: fill must be a function');
  let out = '';
  let refills = 0;
  while (out.length < length) {
    if (++refills > MAX_REFILLS) throw new Error('randomBase36: fill gave no usable bytes');
    const bytes = new Uint8Array(16);
    fill(bytes);
    for (let i = 0; i < bytes.length && out.length < length; i++) {
      if (bytes[i] < 252) out += ALPHABET[bytes[i] % 36];
    }
  }
  return out;
}

/** A new file id, `f_` and 12 characters: always a file id (classic 1.1's shape, §4.8). */
export function newFileId(fill) {
  return 'f_' + randomBase36(12, fill);
}

/** A new task id, `t_` and 12 characters from crypto (§4.2: the `t_...` format is unchanged). */
export function newTaskId(fill) {
  return 't_' + randomBase36(12, fill);
}
