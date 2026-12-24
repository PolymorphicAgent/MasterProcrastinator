// tests/unit/boot-classic.test.js (v1.3.9, item 10): src/boot/classic.js, the plain script that sends a browser that chose classic to /v1/.
//
// The file is run in a `vm` context with a fake `location`, `localStorage` and `document.documentElement`. A Proxy records every access of
// `localStorage`; the context's own global names are compared before and after (the script adds none).
//
// Mutations (each made once in a scratch copy, never committed; each fails the test named):
//   - `!== '1'` written as `=== null` (any stored value leaves)                            -> the exact-value cases;
//   - `search.includes('v2')` for `URLSearchParams(...).has('v2')`                         -> `?xv2=1` and `?v20` stay on the page;
//   - the marker set after `location.replace`                                              -> the order test;
//   - `location.href = 'v1/'` for `location.replace('v1/')`                                -> the replace test;
//   - (v1.7.1) no `onLine` look; a falsy `onLine` taken for offline; the marker without the `return`; the look before the stored choice's -> the offline cases.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const FILE = fileURLToPath(new URL('../../src/boot/classic.js', import.meta.url));
const CODE = fs.readFileSync(FILE, 'utf8');

/**
 * Run the script once. `store` is the stored value of mp.classic (undefined: absent), `getItem` can be replaced (to throw), `source` is the code.
 * Returns { calls, access, attrs, logs, added } where `calls` is the order of the observable steps.
 */
function run({ search = '', hash = '', store, getItem, source = CODE, storageThrows = false, onLine = true } = {}) {
  const calls = [];
  const access = [];
  const attrs = {};
  const logs = [];
  const location = {
    search,
    hash,
    replace(url) { calls.push(['replace', url]); },
    assign(url) { calls.push(['assign', url]); },
    set href(v) { calls.push(['href', v]); },
    get href() { return `http://x.invalid/${search}${hash}`; },
    reload() { calls.push(['reload']); },
  };
  const real = {
    getItem: getItem ?? ((k) => (k === 'mp.classic' && store !== undefined ? store : null)),
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
    key: () => null,
    length: 0,
  };
  const localStorage = new Proxy(real, {
    get(t, name) {
      access.push(String(name));
      return t[name];
    },
    set(t, name, v) {
      access.push(`set ${String(name)}`);
      t[name] = v;
      return true;
    },
    has(t, name) {
      access.push(`has ${String(name)}`);
      return name in t;
    },
  });
  const documentElement = {
    setAttribute(name, value) {
      calls.push(['mark', name]);
      attrs[name] = value;
    },
    hasAttribute: (name) => Object.hasOwn(attrs, name),
  };
  const document = new Proxy({ documentElement }, {
    get(t, name) {
      if (name === 'documentElement') return t.documentElement;
      access.push(`document.${String(name)}`);
      return undefined;
    },
  });
  const consoleStub = new Proxy({}, { get: () => (...a) => logs.push(a) });
  const context = vm.createContext({ location, document, URLSearchParams, console: consoleStub, navigator: { onLine } });
  if (storageThrows) {
    Object.defineProperty(context, 'localStorage', { get() { throw new Error('SecurityError'); }, enumerable: true, configurable: true });
  } else {
    context.localStorage = localStorage;
  }
  const before = new Set(Object.getOwnPropertyNames(context));
  vm.runInContext(source, context, { filename: 'classic.js' });
  const added = Object.getOwnPropertyNames(context).filter((n) => !before.has(n));
  return { calls, access, attrs, logs, added };
}

const replaced = (r) => r.calls.filter((c) => c[0] === 'replace');

describe('src/boot/classic.js: when it leaves', () => {
  test('mp.classic exactly "1" and no ?v2: one replace to v1/ with the marker first, nothing else', () => {
    const r = run({ store: '1' });
    assert.deepEqual(r.calls, [['mark', 'data-mp-leaving'], ['replace', 'v1/']]);
  });

  test('the target is relative and carries no query or hash, whatever the address had', () => {
    for (const [search, hash] of [['', ''], ['?x=1', ''], ['', '#top'], ['?a=b&c=d', '#z']]) {
      assert.deepEqual(replaced(run({ store: '1', search, hash })), [['replace', 'v1/']], `${search}${hash}`);
    }
  });

  test('the marker is set before the navigation starts', () => {
    const r = run({ store: '1' });
    assert.deepEqual(r.calls.map((c) => c[0]), ['mark', 'replace']);
    assert.equal(r.attrs['data-mp-leaving'], '');
  });

  test('replace, never a second history entry: no assign, no href write, no reload', () => {
    const r = run({ store: '1' });
    assert.deepEqual(r.calls.map((c) => c[0]).filter((n) => n !== 'mark'), ['replace']);
  });

  test('"on" is exactly "1": "1 ", "true", "0", "", "2", " 1" and an absent key stay', () => {
    for (const store of ['1 ', ' 1', 'true', '0', '', '2', '11', 'yes', undefined]) {
      const r = run({ store });
      assert.deepEqual(r.calls, [], JSON.stringify(store));
      assert.deepEqual(r.attrs, {}, `${JSON.stringify(store)} sets no marker`);
    }
  });

  test('a ?v2 load stays: ?v2, ?a=1&v2, ?v2=0, ?v2=, ?a=1&v2=x&b (the parameter is named v2, any value)', () => {
    for (const search of ['?v2', '?a=1&v2', '?v2=0', '?v2=', '?a=1&v2=x&b']) {
      const r = run({ store: '1', search });
      assert.deepEqual(r.calls, [], search);
      assert.deepEqual(r.attrs, {}, `${search} sets no marker`);
    }
  });

  test('a name that only contains v2 is not ?v2: ?xv2=1, ?v20, ?V2, ?a=v2 and #v2 still leave', () => {
    for (const [search, hash] of [['?xv2=1', ''], ['?v20', ''], ['?V2', ''], ['?a=v2', ''], ['', '#v2']]) {
      assert.deepEqual(replaced(run({ store: '1', search, hash })), [['replace', 'v1/']], `${search}${hash}`);
    }
  });
});

// v1.7.1 (item 6): classic is not kept by the service worker.
describe('src/boot/classic.js: offline', () => {
  test('where it would leave, it stays and marks the page for the toast: no navigation, no leaving marker', () => {
    for (const search of ['', '?x=1']) {
      const r = run({ store: '1', search, onLine: false });
      assert.deepEqual(r.calls, [['mark', 'data-mp-classic-offline']]);
      assert.deepEqual(r.attrs, { 'data-mp-classic-offline': '' });
      assert.deepEqual(r.logs, []);
    }
  });

  test('a ?v2 load, or a browser that did not choose classic, marks nothing', () => {
    assert.deepEqual(run({ store: '1', search: '?v2', onLine: false }).calls, []);
    for (const store of [undefined, '0', '1 ']) assert.deepEqual(run({ store, onLine: false }).calls, []);
  });

  test('only exactly false is offline: a browser that does not say leaves as before', () => {
    for (const onLine of [true, undefined, null, 0]) assert.deepEqual(run({ store: '1', onLine }).calls, [['mark', 'data-mp-leaving'], ['replace', 'v1/']], String(onLine));
  });
});

describe('src/boot/classic.js: what it touches', () => {
  test('a getItem that throws: no navigation, no marker, nothing logged, nothing thrown', () => {
    const r = run({ store: '1', getItem: () => { throw new Error('blocked'); } });
    assert.deepEqual(r.calls, []);
    assert.deepEqual(r.logs, []);
  });

  test('a localStorage that throws on access at all: no navigation, nothing logged', () => {
    const r = run({ store: '1', storageThrows: true });
    assert.deepEqual(r.calls, []);
    assert.deepEqual(r.logs, []);
  });

  test('localStorage is touched by one getItem of mp.classic and nothing else (a Proxy records every access)', () => {
    const keys = [];
    run({ store: '1', getItem: (k) => { keys.push(k); return '1'; } });
    assert.deepEqual(keys, ['mp.classic']);
    const r = run({ store: '1' });
    assert.deepEqual(r.access.filter((a) => !a.startsWith('document.')), ['getItem']);
    const stay = run({ store: '0' });
    assert.deepEqual(stay.access.filter((a) => !a.startsWith('document.')), ['getItem']);
  });

  test('a ?v2 load reads nothing at all', () => {
    const r = run({ store: '1', search: '?v2' });
    assert.deepEqual(r.access, []);
  });

  test('the page is touched only through documentElement (the marker): no element, no innerHTML', () => {
    const r = run({ store: '1' });
    assert.deepEqual(r.access.filter((a) => a.startsWith('document.')), []);
    assert.deepEqual(r.calls.filter((c) => c[0] === 'mark'), [['mark', 'data-mp-leaving']]);
  });

  test('no global is added to the page, and nothing is logged', () => {
    for (const store of ['1', '0', undefined]) {
      const r = run({ store });
      assert.deepEqual(r.added, [], JSON.stringify(store));
      assert.deepEqual(r.logs, []);
    }
  });

  test('the source: one IIFE whose body is one try with an empty catch, no timer, no write, no innerHTML', () => {
    const code = CODE.split('\n').filter((l) => !l.trimStart().startsWith('//')).join('\n');
    assert.match(code, /^\(function \(\) \{\n {2}try \{[\s\S]*\n {2}\} catch \{\}\n\}\)\(\);\s*$/);
    assert.deepEqual(code.match(/\b(setTimeout|setInterval|requestAnimationFrame|innerHTML|setItem|removeItem|sessionStorage|indexedDB|console|createElement|fetch)\b/g), null);
    assert.equal((code.match(/location\.replace\(/g) ?? []).length, 1);
    assert.equal((code.match(/getItem\(/g) ?? []).length, 1);
  });
});
