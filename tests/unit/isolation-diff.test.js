// tests/helpers/isolation-diff.js (v1.3.1, item 18): the comparison behind the isolation fixture. Equal snapshots give no line; each kind of
// difference gives its line; and no line ever holds a stored value (a planted 'SECRET' never appears).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isolationDiff } from '../helpers/isolation-diff.js';

const blob = (over = {}) => ({ size: 5, type: 'text/plain', sha256: 'aa'.repeat(32), ...over });
const rec = (id, data = {}) => ({ store: 'files', id, data: { id, name: `${id}.txt`, type: 'text/plain', blob: blob(), ...data } });

function snap(over = {}) {
  return {
    local: [['hw.tasks', '[]'], ['hw.tasksSeal', '2:abcdef01'], ['noFirstVisit', 'true']],
    databases: ['masterProcrastinator'],
    db: { version: 1, stores: ['files'], records: [rec('f_a'), rec('f_b')] },
    ...over,
  };
}
const copy = (s) => JSON.parse(JSON.stringify(s));

describe('isolationDiff', () => {
  test('equal snapshots give no line', () => {
    assert.deepEqual(isolationDiff(snap(), snap()), []);
    assert.deepEqual(isolationDiff({ local: [], databases: [], db: null }, { local: [], databases: [], db: null }), []);
  });

  test('a localStorage key added, removed or changed names the key', () => {
    const b = snap();
    const added = copy(b);
    added.local.push(['hw.extra', 'x']);
    assert.deepEqual(isolationDiff(b, added), ['localStorage key added: hw.extra']);
    assert.deepEqual(isolationDiff(added, b), ['localStorage key removed: hw.extra']);
    const changed = copy(b);
    changed.local[0][1] = '[1]';
    assert.deepEqual(isolationDiff(b, changed), ['localStorage key changed: hw.tasks']);
  });

  test('masterProcrastinator created or deleted (a preview that made it, or removed it)', () => {
    const none = snap({ databases: [], db: null });
    assert.deepEqual(isolationDiff(none, snap()), ['database masterProcrastinator created']);
    assert.deepEqual(isolationDiff(snap(), none), ['database masterProcrastinator deleted']);
  });

  test('its version, a store and a record are each named', () => {
    const b = snap();
    const v = copy(b);
    v.db.version = 2;
    assert.deepEqual(isolationDiff(b, v), ['database masterProcrastinator version changed']);
    const s = copy(b);
    s.db.stores.push('kv');
    assert.deepEqual(isolationDiff(b, s), ['masterProcrastinator store added: kv']);
    assert.deepEqual(isolationDiff(s, b), ['masterProcrastinator store removed: kv']);
    const r = copy(b);
    r.db.records.push(rec('f_c'));
    assert.deepEqual(isolationDiff(b, r), ['masterProcrastinator record added: files/f_c']);
    assert.deepEqual(isolationDiff(r, b), ['masterProcrastinator record removed: files/f_c']);
  });

  test('a changed record names its fields, a blob by size, type or digest (the version and the digest each count)', () => {
    const b = snap();
    const name = copy(b);
    name.db.records[0].data.name = 'other.txt';
    assert.deepEqual(isolationDiff(b, name), ['masterProcrastinator record changed: files/f_a (name)']);
    for (const part of ['size', 'type', 'sha256']) {
      const c = copy(b);
      c.db.records[1].data.blob[part] = part === 'size' ? 6 : 'different';
      assert.deepEqual(isolationDiff(b, c), [`masterProcrastinator record changed: files/f_b (blob.${part})`]);
    }
    const added = copy(b);
    added.db.records[0].data.addedAt = 5;
    assert.deepEqual(isolationDiff(b, added), ['masterProcrastinator record changed: files/f_a (addedAt)']);
  });

  test('a database other than mpPreview added or removed is named; masterProcrastinator has its own lines only', () => {
    const b = snap();
    const more = copy(b);
    more.databases.push('somethingElse');
    assert.deepEqual(isolationDiff(b, more), ['database added: somethingElse']);
    assert.deepEqual(isolationDiff(more, b), ['database removed: somethingElse']);
  });

  test('a value never appears in a line', () => {
    const b = snap();
    const a = copy(b);
    a.local[0][1] = 'SECRET-local';
    a.local.push(['hw.new', 'SECRET-new']);
    a.db.records[0].data.name = 'SECRET-name';
    a.db.records[1].data.blob.sha256 = 'SECRET-digest';
    a.db.records.push(rec('f_z', { name: 'SECRET-added' }));
    const lines = isolationDiff(b, a);
    assert.ok(lines.length >= 4, lines.join('\n'));
    for (const line of lines) assert.ok(!line.includes('SECRET'), line);
  });
});
