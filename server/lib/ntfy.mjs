// Sending a reminder through ntfy (v1.8.1, item 4): the three settings, the one POST and the words of a message. No side
// effects when imported.
//
// A message is a JSON document POSTed to the ntfy server's root address: the topic is only in `topic` and what a user
// wrote only in the text, never in a URL or a header. (At a topic's own address ntfy would publish the whole document,
// every device's topic in it, as text; so an address with a path is refused.) A redirect is not followed, and the answer's
// body is thrown away unread.
//
// send() never throws. Nothing here logs, and no result or reason holds anything that was given: the text of a failed
// fetch's error can hold the token or an address.

export const DEFAULT_SERVER = 'https://ntfy.sh';
/** How long one POST may take. */
export const DEADLINE_MS = 10_000;
/** The most bytes of UTF-8 a message's words may have. */
export const MAX_MESSAGE_BYTES = 3500;
export const TEST_WORDS = 'This is a test notification';

const TITLE = 'Master Procrastinator';
const TAGS = ['alarm_clock'];
const TOKEN = /^[\x21-\x7e]{1,256}$/;

// --- the settings ---

/** `text` as an absolute http or https URL without user, password, query or fragment, else null. */
function addressOf(text) {
  // The parser alone would take "http:host" too, and would drop an empty "?" or "#".
  if (!/^https?:\/\//i.test(text) || /[?#]/.test(text)) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  return url.username === '' && url.password === '' ? url : null;
}

/**
 * NTFY_SERVER, PUBLIC_URL and NTFY_TOKEN of the environment object it is given: { ok: true, settings: { server, click,
 * token } } (`click` and `token` null when unset), or { ok: false, reason }. An empty value counts as unset.
 */
export function parseNtfy(env) {
  const refuse = (reason) => ({ ok: false, reason });
  const server = addressOf(env.NTFY_SERVER || DEFAULT_SERVER);
  if (!server) return refuse('NTFY_SERVER is not an http or https address');
  if (server.pathname !== '/') return refuse("NTFY_SERVER must be the server's address without a topic or path");
  const click = env.PUBLIC_URL ? addressOf(env.PUBLIC_URL) : null;
  if (env.PUBLIC_URL && !click) return refuse('PUBLIC_URL is not an http or https address');
  const token = env.NTFY_TOKEN || null;
  if (token !== null && !TOKEN.test(token)) return refuse('NTFY_TOKEN is not a token');
  return { ok: true, settings: { server: server.href, click: click?.href ?? null, token } };
}

// --- the words ---

const bytesOf = (text) => Buffer.byteLength(text, 'utf8');

/**
 * The words of one message: `reminders` are a batch's, their titles already cleaned (schedules.mjs). One reminder is its
 * title; several are their number, then each title there is on its own line. Lines that don't fit into MAX_MESSAGE_BYTES
 * are left out, whole, and the last line says how many.
 */
export function wordsFor(reminders, { late = false } = {}) {
  const mark = late ? ' (late)' : '';
  if (reminders.length === 1) return `${reminders[0].title ?? 'An item is due'}${mark}`;
  const first = `${reminders.length} items are due${mark}`;
  const titles = reminders.flatMap(({ title }) => (title === undefined ? [] : [title]));
  const all = [first, ...titles].join('\n');
  if (bytesOf(all) <= MAX_MESSAGE_BYTES) return all;
  const lines = [first];
  let size = bytesOf(first);
  for (const [i, title] of titles.entries()) {
    const next = size + 1 + bytesOf(title);
    // Room must be left for the line that counts the rest.
    if (next + 1 + bytesOf(`and ${titles.length - i - 1} more`) > MAX_MESSAGE_BYTES) break;
    lines.push(title);
    size = next;
  }
  lines.push(`and ${titles.length - (lines.length - 1)} more`);
  return lines.join('\n');
}

// --- the POST ---

const resultOf = (ok, retry, reason, status, retryAfter = null) => ({ ok, retry, reason, status, retryAfter });

/** Retry-After in whole seconds, or null. A date is not read. */
function secondsOf(text) {
  return text !== null && /^[0-9]+$/.test(text) ? Math.min(Number(text), Number.MAX_SAFE_INTEGER) : null;
}

/** What an answer's status (and its Retry-After) means. */
function resultFor(response) {
  const { status } = response;
  if (status >= 200 && status < 300) return resultOf(true, false, null, status);
  const reason = status === 429 ? 'busy' : status >= 500 && status < 600 ? 'server' : null;
  if (reason === null) return resultOf(false, false, 'rejected', status);
  return resultOf(false, true, reason, status, secondsOf(response.headers.get('retry-after')));
}

/**
 * @param {object} options
 *   settings: from parseNtfy.
 *   fetch: as the global one.
 *   timers: { set(fn, ms), clear(handle) }, for the deadline.
 */
export function createNtfy({ settings, fetch, timers }) {
  const headers = {
    'Content-Type': 'application/json',
    ...(settings.token === null ? {} : { Authorization: `Bearer ${settings.token}` }),
  };

  return {
    /**
     * One POST of { topic, message }. Resolves to { ok, retry, reason, status, retryAfter }: `ok` for a 2xx; `retry` for
     * a 429 ('busy'), a 5xx ('server'), or no answer at all ('network', status null: a failed connection, the deadline or
     * `signal`); anything else, a redirect too, is 'rejected' for good.
     */
    async send({ topic, message }, signal) {
      const controller = new AbortController();
      const abort = () => controller.abort();
      let deadline;
      try {
        if (signal?.aborted) abort();
        signal?.addEventListener('abort', abort, { once: true });
        deadline = timers.set(abort, DEADLINE_MS);
        const response = await fetch(settings.server, {
          method: 'POST',
          headers: { ...headers },
          body: JSON.stringify({ topic, title: TITLE, message, click: settings.click ?? undefined, tags: TAGS }),
          redirect: 'manual',
          signal: controller.signal,
        });
        response.body?.cancel().catch(() => {});
        return resultFor(response);
      } catch {
        return resultOf(false, true, 'network', null);
      } finally {
        timers.clear(deadline);
        signal?.removeEventListener('abort', abort);
      }
    },
  };
}
