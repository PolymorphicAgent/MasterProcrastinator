// v1.1.4, I3 (item 26): an export built from parts.
//
// Before, buildExportTasks kept every stored file's data URL in the task copies and one JSON.stringify(..., null, 2) made the whole file one
// string before its Blob: at the peak the files were held as base64 two or three times, and files totalling more than about 384 MiB made
// Export fail before it wrote anything (V8's cap on one string). Now each stored file's data URL goes into a Blob of its own right after
// its encode (`newExportHold` in js/store.js), the tree holds a sentinel in its place, and the file's Blob is made from the text between
// the sentinels and those Blobs. The bytes are those of one stringify of the same tree.
//
// What is shown here: the bytes (against the page's own oracle, `buildExportTasks(state.tasks, false)` stringified once, and against a text
// built in this file from the seeded values), the Blob's parts and their order (a spy on `Blob` and on the reader), a scaled copy of the cap,
// and the files question's retry (a fresh hold). The real cap and the memory peak are untestable here (CP-1, real data).
//
// The tests that store a Blob run in the Chromium projects (desktop, tablet, mobile); the bytes test with inline data only is @smoke, so
// Firefox and WebKit run it too (WebKit on Windows can't store a Blob).

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { task } from './store-support.js';
import { PNG_DATA, WORDS, bootWith, dialogsOf, legacy } from './inline-support.js';

guard();

const MiB = 1024 * 1024;
const EXPORTED_AT = '2026-12-12T10:00:00.000Z';
const LS = String.fromCharCode(0x2028);
const PS = String.fromCharCode(0x2029);
const LONE = String.fromCharCode(0xd800);
/** A data URL that is awkward for JSON: quotes, a backslash, U+2028, U+2029, a lone surrogate, a newline. */
const HOSTILE = 'data:text/plain,"quoted"\\back' + LS + PS + LONE + String.fromCharCode(10) + "'single'";

const FAKE_TEXT = 'fake-reader-content-of-its-own-size';
const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const urlOf = (type, text) => `data:${type};base64,${b64(text)}`;
const att = (id, name, type = 'text/plain') => ({ id, name, type });

/** The file's text, parsed, from one click on Export. */
async function exportText(page) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator('#exportBtn').click()]);
  const chunks = [];
  for await (const c of await d.createReadStream()) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

/** The export's text of the page's own oracle: one stringify of buildExportTasks(state.tasks, false). */
const oracleText = (page) => page.evaluate(async (exportedAt) => JSON.stringify({ version: 1, exportedAt, tasks: await buildExportTasks(state.tasks, false) }, null, 2), EXPORTED_AT);

const fixClock = (page) => page.clock.setFixedTime(EXPORTED_AT);

/** A reader that gives HOSTILE for the one blob of `size` bytes and reads every other blob as usual. */
const hostileReaderFor = (page, size) => page.addInitScript(([bytes, text]) => {
  const read = FileReader.prototype.readAsDataURL;
  FileReader.prototype.readAsDataURL = function (blob) {
    if (blob.size !== bytes) return read.call(this, blob);
    setTimeout(() => {
      Object.defineProperty(this, 'result', { value: text, configurable: true });
      if (this.onload) this.onload(new Event('load'));
    }, 0);
  };
}, [size, HOSTILE]);

/** A spy on the constructor of Blob and on the reader, recording from `window.__rec = true` on (the Export click). */
const spyBlobs = (page) => page.addInitScript(() => {
  window.__events = [];
  window.__rec = false;
  const Native = window.Blob;
  window.Blob = new Proxy(Native, {
    construct(target, args) {
      if (window.__rec) {
        const parts = (args[0] || []).map((p) => (typeof p === 'string' ? { string: p.length } : { blob: true }));
        window.__events.push({ kind: 'blob', type: (args[1] && args[1].type) || '', parts });
      }
      return Reflect.construct(target, args);
    },
  });
  const read = FileReader.prototype.readAsDataURL;
  FileReader.prototype.readAsDataURL = function (blob) {
    if (window.__rec) window.__events.push({ kind: 'read', size: blob.size });
    return read.call(this, blob);
  };
});
const startRecording = (page) => page.evaluate(() => { window.__rec = true; });
const eventsOf = (page) => page.evaluate(() => window.__events);

test('the file\'s bytes are one stringify of the same tree: stored icon and attachments, a shared file, inline data, unknown fields, a __proto__ key, missing records, a stored marker, hostile data URLs', async ({ page }) => {
  await fixClock(page);
  await hostileReaderFor(page, FAKE_TEXT.length); // the stored file whose data URL the fake reader makes hostile (its size is the key)

  const protoTask = task('t_p1', 'Stored things', { iconId: 'f_pic', attachments: [att('f_a1', 'a1.txt'), att('f_a2', 'a2.txt')] });
  protoTask.unknown = { deep: { x: [1, 2, { y: null }], 'key "with" quotes': '\\' } };
  protoTask.meta = JSON.parse('{"__proto__":{"p":1},"k":2}');
  Object.defineProperty(protoTask, '__proto__', { value: { own: true }, enumerable: true, writable: true, configurable: true });
  const hostileInline = legacy('t_p3', 'Inline "hostile" ' + LS + LONE, { icon: { dataURL: HOSTILE, name: 'ic.png', type: 'image/png' }, atts: [{ name: 'in.txt', dataURL: HOSTILE }] });
  const list = [
    protoTask,
    task('t_p2', 'Shares a file', { attachments: [att('f_a1', 'a1.txt')] }),
    hostileInline,
    task('t_p4', 'Missing records', { iconId: 'f_gone1', attachments: [att('f_gone2', 'gone.txt')], iconOmitted: true }),
    task('t_p5', 'A stale marker', { iconOmitted: true }),
    task('t_p6', 'Fake reader', { attachments: [att('f_fake', 'fake.txt')] }),
  ];
  await bootWith(page, list, {
    files: [
      { id: 'f_pic', name: 'stored.png', type: 'image/png', dataURL: PNG_DATA },
      { id: 'f_a1', name: 'a1.txt', type: 'text/plain', text: 'one' },
      { id: 'f_a2', name: 'a2.txt', type: 'text/plain', text: 'two' },
      { id: 'f_fake', name: 'fake.txt', type: 'text/plain', text: FAKE_TEXT },
    ],
    config: { putFail: 'all' }, // the inline data stays inline: Export writes it as stored and never holds it
  });
  dialogsOf(page, true);

  const text = await exportText(page);
  expect(text).toBe(await oracleText(page));
  const expected = [
    { ...protoTask, iconDataURL: PNG_DATA, iconName: 'stored.png', iconType: 'image/png', attachments: [{ name: 'a1.txt', type: 'text/plain', dataURL: urlOf('text/plain', 'one') }, { name: 'a2.txt', type: 'text/plain', dataURL: urlOf('text/plain', 'two') }] },
    { ...list[1], attachments: [{ name: 'a1.txt', type: 'text/plain', dataURL: urlOf('text/plain', 'one') }] },
    hostileInline,
    { ...list[3], iconOmitted: undefined, attachments: [] },
    { ...list[4], iconOmitted: undefined, attachments: [] },
    { ...list[5], attachments: [{ name: 'fake.txt', type: 'text/plain', dataURL: HOSTILE }] },
  ];
  expect(text).toBe(JSON.stringify({ version: 1, exportedAt: EXPORTED_AT, tasks: expected }, null, 2));
  expect(text).not.toMatch(/"[a-z][a-z0-9]*_\d+"/); // no token of the hold is left in the file
  expect(JSON.parse(text).tasks[5].attachments[0].dataURL).toBe(HOSTILE);
});

test('the bytes of an export with inline data only equal one stringify of the same tree', { tag: '@smoke' }, async ({ page }) => {
  await fixClock(page);
  const items = [
    legacy('t_s1', 'Inline "hostile" ' + LS, { icon: { dataURL: HOSTILE, name: 'ic.png', type: 'image/png' }, atts: [{ name: 'in.txt', dataURL: HOSTILE }] }),
    task('t_s2', 'Plain', { unknown: { a: [1, { b: LONE }] } }),
  ];
  await bootWith(page, items, { config: { putFail: 'all' } });
  const text = await exportText(page);
  expect(text).toBe(JSON.stringify({ version: 1, exportedAt: EXPORTED_AT, tasks: items }, null, 2));
  expect(text).toBe(await oracleText(page));
});

test('the file\'s Blob is made from parts: one Blob per stored file, none of the parts longer than 50,000 characters, in the order read, Blob, read, Blob, read, Blob, file', async ({ page }) => {
  await spyBlobs(page);
  const files = ['f_m1', 'f_m2', 'f_m3'].map((id, n) => ({ id, name: `${id}.bin`, type: 'application/octet-stream', bytes: new Uint8Array(MiB).fill(n + 1) }));
  await bootWith(page, [task('t_m', 'Three files', { attachments: files.map((f) => att(f.id, f.name, f.type)) })], { files });
  // the draw's pills read their files and make their own typed Blob copies after the first render: the spy records from the Export click on,
  // so it starts when the three pills have their URLs (IN-2: it used to start at once, and a slow read put three extra 'blob' events first)
  await expect(page.locator('.attachment-pill[href^="blob:"]')).toHaveCount(3);
  await startRecording(page);
  const text = await exportText(page);
  const events = await eventsOf(page);

  expect(events.map((e) => e.kind)).toEqual(['read', 'blob', 'read', 'blob', 'read', 'blob', 'blob']);
  for (const n of [1, 3, 5]) {
    expect(events[n].parts).toHaveLength(1); // the data URL's JSON text in a Blob of its own
    expect(events[n].parts[0].string).toBeGreaterThan(1.3 * MiB); // 1 MiB as base64, with its header and quotes
    expect(events[n].type).toBe('');
  }
  const file = events[6];
  expect(file.type).toBe('application/json');
  expect(file.parts.length).toBeGreaterThan(1);
  expect(file.parts.filter((p) => p.blob)).toHaveLength(3);
  for (const p of file.parts) if (p.string !== undefined) expect(p.string).toBeLessThanOrEqual(50000);
  const lengths = JSON.parse(text).tasks[0].attachments.map((a) => a.dataURL.length);
  expect(lengths).toEqual([1, 2, 3].map((n) => ('data:application/octet-stream;base64,' + Buffer.alloc(MiB, n).toString('base64')).length));
});

test('an export that reads no stored file has one part: the text', async ({ page }) => {
  await spyBlobs(page);
  await bootWith(page, [task('t_n1', 'Plain'), legacy('t_n2', 'Inline', { atts: [{ name: 'i.txt', text: 'inline' }] })], { config: { putFail: 'all' } });
  await startRecording(page);
  await exportText(page);
  const events = await eventsOf(page);
  expect(events).toHaveLength(1);
  expect(events[0].type).toBe('application/json');
  expect(events[0].parts).toHaveLength(1);
});

test('a scaled copy of the cap: where one stringify of the whole tree would throw, three stored files of 1.5 MiB export with the right bytes and no question', async ({ page }) => {
  test.setTimeout(90_000);
  await fixClock(page);
  await page.addInitScript(() => {
    const real = JSON.stringify;
    JSON.stringify = function (...args) {
      const result = real.apply(this, args);
      if (typeof result === 'string' && result.length > 4_000_000) throw new RangeError('Invalid string length');
      return result;
    };
  });
  const size = 1.5 * MiB;
  const files = ['f_c1', 'f_c2', 'f_c3'].map((id, n) => ({ id, name: `${id}.bin`, type: 'application/octet-stream', bytes: new Uint8Array(size).fill(n + 1) }));
  const att3 = files.map((f) => att(f.id, f.name, f.type));
  const t = task('t_c', 'Big', { attachments: att3 });
  await bootWith(page, [t], { files });
  const seen = dialogsOf(page, true);
  const text = await exportText(page);
  expect(seen).toEqual([]); // no "Export failed", no files question
  const expected = { version: 1, exportedAt: EXPORTED_AT, tasks: [{ ...t, attachments: files.map((f, n) => ({ name: f.name, type: f.type, dataURL: `data:application/octet-stream;base64,${Buffer.alloc(size, n + 1).toString('base64')}` })) }] };
  // (the test's own stringify is the real one: the wrapper is in the page)
  expect(text).toBe(JSON.stringify(expected, null, 2));
  expect(text.length).toBeGreaterThan(4_000_000);
});

test('the files question\'s retry gets its own hold: the first file is read and held, the second record\'s read fails, and after OK the file is the marker file with no part of the first attempt', async ({ page }) => {
  await fixClock(page);
  await spyBlobs(page);
  const list = [task('t_r', 'Retry', { iconId: 'f_pic', attachments: [att('f_x1', 'x1.txt'), att('f_x2', 'x2.txt')] })];
  await bootWith(page, list, {
    files: [
      { id: 'f_pic', name: 'stored.png', type: 'image/png', dataURL: PNG_DATA },
      { id: 'f_x1', name: 'x1.txt', type: 'text/plain', text: 'first' },
      { id: 'f_x2', name: 'x2.txt', type: 'text/plain', text: 'second' },
    ],
  });
  await page.evaluate(() => {
    const original = window.getFileRecord;
    window.getFileRecord = async function (id) {
      if (id === 'f_x2') throw new DOMException('Simulated failure of the record read', 'UnknownError');
      return original.apply(this, arguments);
    };
  });
  const seen = dialogsOf(page, true);
  // the draw's reads are done when the icon and both pills have their URLs (the draw read x2 before the planted failure above)
  await expect(page.locator('.todo-item .icon[src^="blob:"]')).toHaveCount(1);
  await expect(page.locator('.attachment-pill[href^="blob:"]')).toHaveCount(2);
  await startRecording(page);
  const text = await exportText(page);
  expect(seen.map((d) => [d.type, d.message])).toEqual([['confirm', WORDS.exportWithout]]);

  const { iconId, ...rest } = list[0];
  const markers = { ...rest, iconOmitted: true, attachments: [{ name: 'x1.txt', type: 'text/plain', omitted: true }, { name: 'x2.txt', type: 'text/plain', omitted: true }] };
  expect(text).toBe(JSON.stringify({ version: 1, exportedAt: EXPORTED_AT, tasks: [markers] }, null, 2));
  const events = await eventsOf(page);
  const file = events[events.length - 1];
  expect(file.type).toBe('application/json');
  expect(file.parts).toEqual([{ string: text.length }]); // the first attempt's two held files are not in it
  expect(events.filter((e) => e.kind === 'read')).toHaveLength(2); // the icon and x1 were read and held before the failure
});
