// A route's body and its JSON answer (v1.8.0; moved here from server/routes/reminders.mjs in v1.9.1, unchanged, so that
// the feedback route reads and answers as the reminder routes do). No side effects when imported.

/** A request's Content-Type that a body route accepts. */
export const JSON_TYPE = /^application\/json[ \t]*(?:;|$)/i;

/** What a body's buffer starts with. It doubles as the body grows. */
const FIRST_BUFFER = 1024;

/**
 * The request's body: its bytes, 'too long' once it passes `limit`, or 'gone' when the connection ends first (the client
 * left, or the server's request timeout answered 408 and closed it). It never rejects.
 *
 * Each chunk is copied into one buffer, which doubles up to the limit, and none is kept: a device may have 60 bodies open,
 * and a body in chunks of one byte would otherwise cost an object of its own for every byte.
 */
export function readBody(req, limit) {
  return new Promise((resolve) => {
    // Destroyed already: no event would come.
    if (req.destroyed) {
      resolve('gone');
      return;
    }
    let buffer = Buffer.allocUnsafe(Math.min(FIRST_BUFFER, limit));
    let size = 0;
    const end = (value) => {
      req.off('data', onData);
      // Let go of it: the listeners live as long as the request does.
      buffer = null;
      resolve(value);
    };
    const onData = (chunk) => {
      const next = size + chunk.length;
      // The rest still flows, to nobody.
      if (next > limit) return end('too long');
      if (next > buffer.length) {
        const larger = Buffer.allocUnsafe(Math.min(limit, Math.max(next, buffer.length * 2)));
        buffer.copy(larger, 0, 0, size);
        buffer = larger;
      }
      chunk.copy(buffer, size);
      size = next;
    };
    req.on('data', onData);
    req.on('end', () => {
      if (buffer !== null) end(buffer.subarray(0, size));
    });
    // Either comes when the connection goes before the body's end. After 'end' they change nothing.
    req.on('error', () => end('gone'));
    req.on('close', () => end('gone'));
  });
}

/** The plain object a body holds as JSON, or null. Nothing is copied from it: each field is read by field(). */
export function objectOf(bytes) {
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

/** Does the request announce a body? Its headers say so, not req.complete, which is false for any request at first. */
export function announcesBody(req) {
  return req.headers['transfer-encoding'] !== undefined || Number(req.headers['content-length']) > 0;
}

/** Answer with `value` as JSON (undefined: no body). `bodyRead`: the request's body was read to its end. */
export function answer(req, res, status, value, { headers = {}, bodyRead = false } = {}) {
  const payload = value === undefined ? undefined : Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    ...(payload ? { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': payload.length } : {}),
    ...headers,
    ...(!bodyRead && announcesBody(req) ? { Connection: 'close' } : {}),
  });
  res.end(payload);
}
