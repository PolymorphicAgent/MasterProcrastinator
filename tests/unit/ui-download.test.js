// Unit tests of src/ui/download.js (v1.3.8, item 8): the one object URL, the anchor and the revoke of every export, over a fake document, a fake URL and
// fake timers, in Node.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): no `revokeObjectURL` at all, the revoke at
// 0 ms, the revoke moved out of the `finally` (a throwing `click()` leaks the URL), the anchor left in the page (not removed), the name unchecked.
// v1.9.0's: the report's Blob typed application/json, `saveReport` taking a .json name, `saveFile` or `saveText` taking a .txt name, the report
// saved without the name checked.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { FILE_NAME_RE, REVOKE_AFTER_MS, saveFile, saveReport, saveText } from '../../src/ui/download.js';
import { reportName } from '../../src/net/feedback.js';

/** A fake document over a recording URL: `log` lists every step in order. */
function world({ clickThrows = false } = {}) {
  const log = [];
  const body = {
    children: [],
    append(node) {
      log.push('append');
      this.children.push(node);
    },
  };
  const URLfake = {
    made: [],
    revoked: [],
    createObjectURL(blob) {
      log.push('create');
      const url = `blob:fake/${this.made.length + 1}`;
      this.made.push({ url, blob });
      return url;
    },
    revokeObjectURL(url) {
      log.push('revoke');
      this.revoked.push(url);
    },
  };
  const doc = {
    body,
    defaultView: { URL: URLfake, Blob },
    createElement(tag) {
      assert.equal(tag, 'a');
      const link = {
        download: '',
        href: '',
        hidden: false,
        removed: false,
        click() {
          log.push('click');
          assert.ok(body.children.includes(link), 'the anchor is in the page while it is clicked');
          if (clickThrows) throw new Error('click failed');
        },
        remove() {
          log.push('remove');
          link.removed = true;
          body.children.splice(body.children.indexOf(link), 1);
        },
      };
      return link;
    },
  };
  return { doc, log, URLfake, body };
}

const blob = () => new Blob(['{"a":1}'], { type: 'application/json' });

describe('saveFile', () => {
  test('one object URL, an anchor appended, clicked and removed in the same step, one revoke 10 s later', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { doc, log, URLfake, body } = world();
    const b = blob();
    let seen = null;
    const original = doc.createElement;
    doc.createElement = (tag) => {
      seen = original(tag);
      return seen;
    };
    saveFile(doc, b, 'todo-list-2026-12-19.json');
    assert.deepEqual(log, ['create', 'append', 'click', 'remove'], 'the URL, then the anchor appended, clicked and removed, with no revoke yet');
    assert.equal(URLfake.made.length, 1);
    assert.equal(URLfake.made[0].blob, b);
    assert.equal(seen.download, 'todo-list-2026-12-19.json');
    assert.equal(seen.href, 'blob:fake/1');
    assert.equal(seen.removed, true);
    assert.equal(body.children.length, 0, 'nothing is left in the page');
    t.mock.timers.tick(REVOKE_AFTER_MS - 1);
    assert.equal(URLfake.revoked.length, 0, 'the URL lives until 10 s');
    t.mock.timers.tick(1);
    assert.deepEqual(URLfake.revoked, ['blob:fake/1']);
    t.mock.timers.tick(60000);
    assert.equal(URLfake.revoked.length, 1, 'exactly one revoke');
    assert.equal(REVOKE_AFTER_MS, 10000);
  });

  test('a throwing click() still removes the anchor and still revokes (once)', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { doc, log, URLfake, body } = world({ clickThrows: true });
    assert.throws(() => saveFile(doc, blob(), 'x.json'), /click failed/);
    assert.deepEqual(log, ['create', 'append', 'click', 'remove']);
    assert.equal(body.children.length, 0);
    assert.equal(URLfake.revoked.length, 0);
    t.mock.timers.tick(REVOKE_AFTER_MS);
    assert.deepEqual(URLfake.revoked, ['blob:fake/1']);
  });

  test('a document that cannot make the anchor still revokes the URL it made', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { doc, URLfake } = world();
    doc.createElement = () => {
      throw new Error('no anchor');
    };
    assert.throws(() => saveFile(doc, blob(), 'x.json'), /no anchor/);
    t.mock.timers.tick(REVOKE_AFTER_MS);
    assert.equal(URLfake.revoked.length, 1);
  });

  test('every call makes its own URL and its own revoke', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { doc, URLfake } = world();
    saveFile(doc, blob(), 'a.json');
    saveFile(doc, blob(), 'b.json');
    t.mock.timers.tick(REVOKE_AFTER_MS);
    assert.deepEqual(URLfake.revoked, ['blob:fake/1', 'blob:fake/2']);
  });

  test('TypeErrors name the function and the field, never the value, and nothing is made first', () => {
    const { doc, log } = world();
    const bad = [
      [() => saveFile(null, blob(), 'x.json'), /^saveFile: doc must be a document$/],
      [() => saveFile({}, blob(), 'x.json'), /^saveFile: doc must be a document$/],
      [() => saveFile({ defaultView: null }, blob(), 'x.json'), /^saveFile: doc must be a document$/],
      [() => saveFile(doc, 'text', 'x.json'), /^saveFile: blob must be a Blob$/],
      [() => saveFile(doc, { size: 1 }, 'x.json'), /^saveFile: blob must be a Blob$/],
      [() => saveFile(doc, undefined, 'x.json'), /^saveFile: blob must be a Blob$/],
    ];
    for (const name of ['', 'x', 'x.txt', 'X.json', '../x.json', 'a/b.json', 'a\\b.json', '-x.json', 'x.json ', ' x.json', 'x.json\n', 'a b.json', 42, null, undefined]) {
      bad.push([() => saveFile(doc, blob(), name), /^saveFile: name must be a lower-case file name ending in \.json$/]);
    }
    for (const [fn, re] of bad) assert.throws(fn, (e) => e instanceof TypeError && re.test(e.message), re.source);
    assert.deepEqual(log, [], 'a bad argument touches neither the URL nor the page');
    assert.throws(() => saveFile(doc, blob(), 'secret-name.txt'), (e) => !e.message.includes('secret-name'));
  });

  test('the name rule: lower-case letters, digits and dashes, then .json', () => {
    for (const ok of ['todo-list-2026-12-19.json', 'master-procrastinator-raw-2026-12-19.json', 'todo-backup-daily-2026-12-19.json', '1.json', 'a.json']) {
      assert.match(ok, FILE_NAME_RE);
    }
    for (const no of ['.json', 'a.json.exe', 'a_b.json', 'A.json', 'é.json']) assert.doesNotMatch(no, FILE_NAME_RE);
  });
});

describe('saveText', () => {
  test('wraps the text in a Blob of type application/json and saves it', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { doc, URLfake } = world();
    saveText(doc, '{"x":2}', 'master-procrastinator-raw-2026-12-19.json');
    assert.equal(URLfake.made.length, 1);
    const { blob: made } = URLfake.made[0];
    assert.equal(made.type, 'application/json');
    assert.equal(made.size, 7);
    t.mock.timers.tick(REVOKE_AFTER_MS);
    assert.equal(URLfake.revoked.length, 1);
  });

  test('a non-string text and a bad name are TypeErrors before anything is made', () => {
    const { doc, log } = world();
    assert.throws(() => saveText(doc, 5, 'x.json'), /^TypeError: saveText: text must be a string$/);
    assert.throws(() => saveText(doc, '{}', 'x.txt'), /^TypeError: saveText: name must be/);
    assert.throws(() => saveText(null, '{}', 'x.json'), /^TypeError: saveText: doc must be a document$/);
    assert.deepEqual(log, []);
  });
});

describe('saveReport', () => {
  test('wraps the text in a plain-text Blob and downloads it, with one revoke', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { doc, log, URLfake, body } = world();
    const name = reportName(new Date(2026, 11, 27));
    saveReport(doc, 'What happened:\nIt broke ×\n', name);
    assert.deepEqual(log, ['create', 'append', 'click', 'remove']);
    assert.equal(body.children.length, 0);
    const { blob: made } = URLfake.made[0];
    assert.equal(made.type, 'text/plain;charset=utf-8');
    assert.equal(await made.text(), 'What happened:\nIt broke ×\n');
    t.mock.timers.tick(REVOKE_AFTER_MS);
    assert.deepEqual(URLfake.revoked, ['blob:fake/1']);
  });

  test('the anchor is named as the report is', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { doc } = world();
    let seen = null;
    const original = doc.createElement;
    doc.createElement = (tag) => {
      seen = original(tag);
      return seen;
    };
    saveReport(doc, 'x', 'master-procrastinator-feedback-2026-12-27.txt');
    assert.equal(seen.download, 'master-procrastinator-feedback-2026-12-27.txt');
    assert.equal(seen.href, 'blob:fake/1');
    t.mock.timers.tick(REVOKE_AFTER_MS);
  });

  test('a bad document, text or name is a TypeError before anything is made', () => {
    const { doc, log } = world();
    assert.throws(() => saveReport(null, 'x', 'a.txt'), /^TypeError: saveReport: doc must be a document$/);
    assert.throws(() => saveReport(doc, 5, 'a.txt'), /^TypeError: saveReport: text must be a string$/);
    for (const name of ['', 'x', 'x.json', 'X.txt', '../x.txt', 'a/b.txt', '-x.txt', 'x.txt ', 'x.txt\n', 'x.txt.exe', 'a b.txt', 42, null, undefined]) {
      assert.throws(() => saveReport(doc, 'x', name), /^TypeError: saveReport: name must be a lower-case file name ending in \.txt$/, String(name));
    }
    assert.deepEqual(log, []);
  });

  test('saveFile and saveText still take JSON names only', () => {
    const { doc, log } = world();
    assert.throws(() => saveFile(doc, blob(), 'report.txt'), /^TypeError: saveFile: name must be a lower-case file name ending in \.json$/);
    assert.throws(() => saveText(doc, 'x', 'report.txt'), /^TypeError: saveText: name must be a lower-case file name ending in \.json$/);
    assert.deepEqual(log, []);
  });
});
