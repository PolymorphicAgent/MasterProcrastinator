// The logic of the 'clientError' handler (server/lib/client-errors.mjs, v1.1.5 R5), driven with fake sockets: which status each
// error gets, when the socket is only destroyed, and that a response which already put its headers on the wire never gets a
// second status line. The real answers, over real sockets, are in tests/server/client-errors.test.js.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { clientErrorAnswer, clientErrorStatus, handleClientError } from '../../server/lib/client-errors.mjs';

const HEADERS = () => ({ 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });

/** A socket that records what is done to it. `httpMessage` is the response attached to it (socket._httpMessage), if any. */
function fakeSocket({ writable = true, httpMessage, writeThrows = false, destroyThrows = false } = {}) {
  const socket = {
    writable,
    _httpMessage: httpMessage,
    writes: [],
    destroyed: 0,
    write(data) {
      if (writeThrows) throw new Error('write failed');
      this.writes.push(data);
    },
    destroy() {
      this.destroyed++;
      if (destroyThrows) throw new Error('destroy failed');
    },
  };
  return socket;
}

describe('clientErrorStatus', () => {
  test('431 for a header overflow, 413 for chunk extensions, 408 for the request timeout, 400 for anything else', () => {
    assert.equal(clientErrorStatus({ code: 'HPE_HEADER_OVERFLOW' }), 431);
    assert.equal(clientErrorStatus({ code: 'HPE_CHUNK_EXTENSIONS_OVERFLOW' }), 413);
    assert.equal(clientErrorStatus({ code: 'ERR_HTTP_REQUEST_TIMEOUT' }), 408);
    for (const err of [{ code: 'HPE_INVALID_URL' }, { code: 'HPE_INVALID_METHOD' }, { code: 'EPIPE' }, new Error('x'), {}, null, undefined, 'HPE_HEADER_OVERFLOW']) {
      assert.equal(clientErrorStatus(err), 400, String(err?.code ?? err));
    }
  });
});

describe('clientErrorAnswer', () => {
  test('a status line, the headers, Content-Length: 0 and Connection: close, no body', () => {
    assert.equal(
      clientErrorAnswer(431, HEADERS()),
      'HTTP/1.1 431 Request Header Fields Too Large\r\nX-Content-Type-Options: nosniff\r\nCache-Control: no-cache\r\nContent-Length: 0\r\nConnection: close\r\n\r\n',
    );
    assert.match(clientErrorAnswer(408, {}), /^HTTP\/1\.1 408 Request Timeout\r\nContent-Length: 0\r\nConnection: close\r\n\r\n$/);
  });
});

describe('handleClientError', () => {
  test('a writable socket with no response: the answer for the error is written, then the socket is destroyed', () => {
    for (const [code, status] of [['HPE_HEADER_OVERFLOW', 431], ['HPE_CHUNK_EXTENSIONS_OVERFLOW', 413], ['ERR_HTTP_REQUEST_TIMEOUT', 408], ['HPE_INVALID_URL', 400], [undefined, 400]]) {
      const socket = fakeSocket();
      handleClientError(Object.assign(new Error('x'), { code }), socket, HEADERS);
      assert.deepEqual(socket.writes, [clientErrorAnswer(status, HEADERS())], String(code));
      assert.equal(socket.destroyed, 1, String(code));
    }
  });

  test('ECONNRESET, or a socket that is not writable: destroyed, nothing written', () => {
    for (const [err, opts] of [
      [{ code: 'ECONNRESET' }, {}],
      [{ code: 'HPE_HEADER_OVERFLOW' }, { writable: false }],
      [{ code: 'ERR_HTTP_REQUEST_TIMEOUT' }, { writable: false }],
      [{ code: 'ECONNRESET' }, { writable: false }],
    ]) {
      const socket = fakeSocket(opts);
      handleClientError(err, socket, HEADERS);
      assert.deepEqual(socket.writes, []);
      assert.equal(socket.destroyed, 1);
    }
  });

  test('a response attached to the socket that has not sent its headers: the answer is written (as Node does)', () => {
    const socket = fakeSocket({ httpMessage: { _headerSent: false } });
    handleClientError({ code: 'ERR_HTTP_REQUEST_TIMEOUT' }, socket, HEADERS);
    assert.deepEqual(socket.writes, [clientErrorAnswer(408, HEADERS())]);
    assert.equal(socket.destroyed, 1);
  });

  test('a response that has sent its headers gets no second status line: the socket is only destroyed', () => {
    for (const code of ['HPE_HEADER_OVERFLOW', 'ERR_HTTP_REQUEST_TIMEOUT', 'HPE_INVALID_URL']) {
      const socket = fakeSocket({ httpMessage: { _headerSent: true } });
      handleClientError({ code }, socket, HEADERS);
      assert.deepEqual(socket.writes, [], code);
      assert.equal(socket.destroyed, 1, code);
    }
  });

  test('it never throws: a write that throws, a header source that throws, and a destroy that throws still end destroyed', () => {
    const w = fakeSocket({ writeThrows: true });
    assert.doesNotThrow(() => handleClientError({ code: 'HPE_INVALID_URL' }, w, HEADERS));
    assert.equal(w.destroyed, 1);
    const h = fakeSocket();
    assert.doesNotThrow(() => handleClientError({ code: 'HPE_INVALID_URL' }, h, () => { throw new Error('headers failed'); }));
    assert.equal(h.destroyed, 1);
    const d = fakeSocket({ destroyThrows: true });
    assert.doesNotThrow(() => handleClientError({ code: 'ECONNRESET' }, d, HEADERS));
    assert.ok(d.destroyed >= 1);
    assert.doesNotThrow(() => handleClientError(new Error('x'), { writable: true, write() { throw new Error('a'); }, destroy() { throw new Error('b'); } }, HEADERS));
  });
});
