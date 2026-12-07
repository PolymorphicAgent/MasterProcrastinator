// The answers Node writes by itself (v1.1.5, brief item 12, R5): a request that never reaches the request handler (a header
// block over 16 KB, a malformed request line, a connection that stalled in its headers) ends in the http server's
// 'clientError' event. Node's own default for it writes a bare status line with no headers at all; this replaces it with the
// same answer carrying the base header set. No side effects when imported.
//
// This mirrors Node 24's default (socketOnError in lib/_http_server.js), and only adds the headers:
//   - ECONNRESET, or a socket that is no longer writable: destroy the socket, say nothing.
//   - otherwise, when no response is attached to the socket or the attached one hasn't put its headers on the wire: write a
//     fixed answer (431 for HPE_HEADER_OVERFLOW, 413 for HPE_CHUNK_EXTENSIONS_OVERFLOW, 408 for ERR_HTTP_REQUEST_TIMEOUT, 400
//     for anything else), then destroy the socket. A response that has begun is never given a second status line.
// Nothing is logged: Node's own handling is silent, and a probe must not be able to fill the log (item 12).
//
// The headers are the caller's (the security headers and Cache-Control: no-cache, never X-MP-Root: an answer given before
// the Host check has passed says nothing about this checkout). Each answer ends in Content-Length: 0 and Connection: close.

import { STATUS_CODES } from 'node:http';

/** The status Node answers for a client error with this `code` (Node 24's socketOnError). */
export function clientErrorStatus(err) {
  switch (err?.code) {
    case 'HPE_HEADER_OVERFLOW':
      return 431;
    case 'HPE_CHUNK_EXTENSIONS_OVERFLOW':
      return 413;
    case 'ERR_HTTP_REQUEST_TIMEOUT':
      return 408;
    default:
      return 400;
  }
}

/** The bytes of one answer: a status line, `headers` (an object of header values), Content-Length: 0, Connection: close, no body. */
export function clientErrorAnswer(status, headers) {
  const lines = [`HTTP/1.1 ${status} ${STATUS_CODES[status]}`];
  for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
  lines.push('Content-Length: 0', 'Connection: close', '', '');
  return lines.join('\r\n');
}

/**
 * The 'clientError' handler's logic: `err` and `socket` are the event's arguments, `headers` a function returning the header
 * set (read per answer). It never throws: whatever goes wrong, the socket is destroyed.
 */
export function handleClientError(err, socket, headers) {
  try {
    if (err?.code === 'ECONNRESET' || !socket.writable) {
      socket.destroy();
      return;
    }
    // The response attached to the socket is visible only through the private socket._httpMessage, and whether it has begun
    // only through its _headerSent: the same two properties Node's own default reads, and the public API has no other way to
    // ask. A response that has sent its headers is left alone (a second status line would corrupt it); we only close.
    const response = socket._httpMessage;
    if (!response || !response._headerSent) socket.write(clientErrorAnswer(clientErrorStatus(err), headers()));
    socket.destroy();
  } catch {
    try {
      socket.destroy();
    } catch {
      // nothing more can be done for this socket
    }
  }
}
