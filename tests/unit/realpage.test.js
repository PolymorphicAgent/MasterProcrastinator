// server/lib/realpage.mjs (v1.3.1, item 6): /real.html is next.html with its one mode marker swapped, and nothing else.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PREVIEW_MARKER, REAL_MARKER, realPageOf } from '../../server/lib/realpage.mjs';

describe('the markers', () => {
  test('are the exact bytes the brief gives', () => {
    assert.equal(PREVIEW_MARKER, '<meta name="mp-mode" content="preview">');
    assert.equal(REAL_MARKER, '<meta name="mp-mode" content="real">');
  });
});

describe('realPageOf', () => {
  test('one marker: the exact result bytes, the rest unchanged', () => {
    const before = `<head>\n  <meta charset="UTF-8" />\n  ${PREVIEW_MARKER}\n  <title>x</title>\n</head>\n`;
    const out = realPageOf(Buffer.from(before));
    assert.ok(Buffer.isBuffer(out));
    assert.equal(out.toString('utf8'), `<head>\n  <meta charset="UTF-8" />\n  <meta name="mp-mode" content="real">\n  <title>x</title>\n</head>\n`);
  });

  test('the input is not changed, and the result is a new Buffer', () => {
    const input = Buffer.from(`a${PREVIEW_MARKER}b`);
    const copy = Buffer.from(input);
    const out = realPageOf(input);
    assert.deepEqual(input, copy);
    assert.notEqual(out, input);
  });

  test('a CRLF file keeps its CRs', () => {
    const out = realPageOf(Buffer.from(`<head>\r\n${PREVIEW_MARKER}\r\n</head>\r\n`));
    assert.equal(out.toString('utf8'), `<head>\r\n${REAL_MARKER}\r\n</head>\r\n`);
  });

  test('no marker is null', () => {
    assert.equal(realPageOf(Buffer.from('<head></head>')), null);
    assert.equal(realPageOf(Buffer.alloc(0)), null);
    assert.equal(realPageOf(Buffer.from(REAL_MARKER)), null);
  });

  test('two markers is null', () => {
    assert.equal(realPageOf(Buffer.from(`${PREVIEW_MARKER}\n${PREVIEW_MARKER}`)), null);
    assert.equal(realPageOf(Buffer.from(`${PREVIEW_MARKER}${PREVIEW_MARKER}`)), null);
  });

  test('the match is exact: another case, quote or spacing is no marker', () => {
    for (const text of [
      '<META name="mp-mode" content="preview">',
      '<meta name="mp-mode" content="PREVIEW">',
      "<meta name='mp-mode' content='preview'>",
      '<meta name="mp-mode"  content="preview">',
      '<meta name="mp-mode" content="preview" />',
      '<meta name="mp-mode" content=" preview">',
    ]) {
      assert.equal(realPageOf(Buffer.from(text)), null, text);
    }
  });

  test('bytes that are not UTF-8 around the marker are kept byte for byte', () => {
    const head = Buffer.from([0xff, 0xfe, 0x80, 0x00, 0xc3]);
    const tail = Buffer.from([0xc0, 0xaf, 0x00, 0xfe]);
    const out = realPageOf(Buffer.concat([head, Buffer.from(PREVIEW_MARKER), tail]));
    assert.deepEqual(out, Buffer.concat([head, Buffer.from(REAL_MARKER), tail]));
  });

  test('a string (or anything but a Buffer) is a TypeError that names the function', () => {
    for (const bad of ['x', PREVIEW_MARKER, new Uint8Array(3), null, undefined, 5, {}]) {
      assert.throws(() => realPageOf(bad), (e) => e instanceof TypeError && /realPageOf/.test(e.message));
    }
  });
});
