// What the server may say about an error (v1.1.5, brief item 12). No side effects when imported.
//
// The logging policy: no access logs, and an error line is "mp-server: " + a fixed message + at most the error's code or
// name. Never err.message (Node's file-system errors embed paths, which can come from the URL), never a URL, a header, a
// Host, a client address, a key or user data.

/** Error codes and names that only mean "the client went away": not an error of ours, so nothing is printed. */
const CLIENT_GONE = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ERR_STREAM_PREMATURE_CLOSE',
  'ERR_STREAM_UNABLE_TO_PIPE',
  'ERR_STREAM_DESTROYED',
  'ERR_STREAM_WRITE_AFTER_END',
  'ERR_HTTP_REQUEST_TIMEOUT',
  'AbortError',
]);

const SAFE_LABEL = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * The only part of an error that is logged: its `code` (a string such as EBUSY), else its `name` (TypeError), else
 * `fallback`. A value that is not a short plain token (a module can throw anything, and a code made of a path or a URL
 * must never reach the log) is replaced by `fallback`.
 */
export function errorLabel(err, fallback = 'unknown') {
  for (const candidate of [err?.code, err?.name]) {
    if (typeof candidate === 'string' && SAFE_LABEL.test(candidate)) return candidate;
  }
  return fallback;
}

/** Is this error just a client that left (before or during a response)? `res` is the response it concerned, if any. */
export function isClientGone(err, res) {
  if (CLIENT_GONE.has(err?.code) || CLIENT_GONE.has(err?.name)) return true;
  return Boolean(res && (res.destroyed || res.socket?.destroyed));
}
