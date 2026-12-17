// Unit tests of the settle (v1.1.2, R1): no commit reads storage within 250 ms of a browser dialog (confirm, alert, prompt),
// because Chromium and WebKit give the page another tab's write that landed while the dialog was open only after the
// dialog's task (WebKit, tens of milliseconds after it). Every dialog of classic goes through storeDialog; a commit that
// starts too soon waits in the queue (the busy state shows) and runs when the 250 ms are over.
// store.js runs in a vm context with a manual clock (tests/helpers/store-vm.js): `s.advance(ms)` moves it, and
// `performance.now()` inside the context reads it.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { CLASSIC_DIRS, classicPathIn } from '../helpers/paths.js';
import { loadStore, sealedLocal, t } from '../helpers/store-vm.js';

const KEY = 'hw.mp_custom_themes_v1';
const setTitle = (id, title) => `const i = findTaskIndex(list, ${JSON.stringify(id)}); if (i < 0) { ctx.missing = true; return null; } list[i] = patchTaskItem(list[i], { title: ${JSON.stringify(title)} }); return list;`;
/** Commit a mutation (a string of code over `list` and `ctx`) that records its result's status in `globalThis.results`. */
function commit(s, body, tag = '') {
  return s.plain(s.run(`tasksCommit({ name: 'test', apply(list, ctx) { ${body} }, done(result) { (globalThis.results ||= []).push(${JSON.stringify(tag)} + result.status); } })`));
}
const results = (s) => s.plain(s.run('globalThis.results || []'));
const storedTitles = (s) => JSON.parse(s.stored()).map((x) => x.title);

describe('storeDialog (every dialog of classic goes through it)', () => {
  test('confirm, alert and prompt reach the browser\'s dialogs through storeUI, with their arguments, and return the answer', () => {
    const s = loadStore({ confirmAnswers: [false], promptAnswers: ['My theme'] });
    assert.equal(s.run(`storeDialog('confirm', 'Sure?')`), false);
    s.run(`storeDialog('alert', 'Done')`);
    assert.equal(s.run(`storeDialog('prompt', 'Name?', 'Default')`), 'My theme');
    s.run(`storeDialog('prompt', 'No default?')`);
    assert.deepEqual(s.confirms.map((c) => c.message), ['Sure?']);
    assert.deepEqual(s.alerts, ['Done']);
    assert.deepEqual(s.prompts, [{ message: 'Name?', value: 'Default' }, { message: 'No default?', value: undefined }]);
  });

  test('the unit tests can replace a dialog through storeUI', () => {
    const s = loadStore();
    s.run(`storeUI.confirm = () => 'stubbed'`);
    assert.equal(s.run(`storeDialog('confirm', 'x')`), 'stubbed');
    assert.equal(s.confirms.length, 0);
  });

  test('the moment it closed is recorded also when the dialog throws', () => {
    const s = loadStore();
    s.run(`storeUI.alert = () => { throw new Error('blocked'); }`);
    assert.throws(() => s.run(`storeDialog('alert', 'x')`), /blocked/);
    assert.equal(s.run('storeSettleLeft()'), 250);
  });

  test('the settle is 250 ms, the same as the re-read delay, and runs from the close of the last dialog', () => {
    const s = loadStore();
    assert.equal(s.run('SETTLE_MS'), 250);
    assert.equal(s.run('SETTLE_MS === SEAL_REREAD_MS'), true);
    assert.equal(s.run('storeSettleLeft()'), 0); // no dialog yet
    s.run(`storeDialog('confirm', 'x')`);
    assert.equal(s.run('storeSettleLeft()'), 250);
    s.advance(100);
    assert.equal(s.run('storeSettleLeft()'), 150);
    s.advance(150);
    assert.equal(s.run('storeSettleLeft()'), 0);
  });
});

describe('tasksCommit after a dialog', () => {
  const L = [t('t_1', 'one'), t('t_2', 'two')];
  const fresh = (extra = {}) => loadStore({ local: sealedLocal(L), state: { tasks: L.map((x) => ({ ...x })) }, putBackAnswers: true, ...extra });

  test('a commit within 250 ms of a dialog is queued (busy), reads nothing, and runs at 250 ms', () => {
    for (const kind of ['confirm', 'alert', 'prompt']) {
      const s = fresh();
      s.run(`storeDialog(${JSON.stringify(kind)}, 'x')`);
      s.advance(100);
      const r = commit(s, setTitle('t_1', 'later'));
      assert.equal(r.status, 'queued', kind);
      assert.deepEqual(s.log, [], kind); // nothing written
      assert.ok(s.events.includes('busy'), kind);
      assert.equal(s.events.at(-1), 'busy', kind);
      s.advance(149);
      assert.deepEqual(results(s), [], kind); // 249 ms: still waiting
      assert.deepEqual(s.log, [], kind);
      s.advance(1);
      assert.deepEqual(results(s), ['written'], kind);
      assert.deepEqual(storedTitles(s), ['later', 'two'], kind);
      assert.equal(s.events.at(-1), 'idle', kind); // the busy state ends with the drain
      assert.equal(s.pendingTimers(), 0, kind);
    }
  });

  test('it reads at the end of the settle, so a write another tab made meanwhile is kept', () => {
    const s = fresh();
    s.run(`storeDialog('confirm', 'Delete this task?')`);
    commit(s, setTitle('t_1', 'mine'));
    s.advance(40); // the other tab's write reaches storage (and the page) after the dialog's task
    const other = [t('t_1', 'one'), t('t_2', 'two'), t('t_3', 'three from the other tab')];
    s.storage.map.set('hw.tasksSeal', sealedLocal(other)['hw.tasksSeal']);
    s.storage.map.set('hw.tasks', JSON.stringify(other));
    s.advance(210);
    assert.deepEqual(results(s), ['written']);
    assert.deepEqual(storedTitles(s), ['mine', 'two', 'three from the other tab']);
  });

  test('a commit 250 ms or more after the dialog runs at once, as before (synchronous, nothing queued, no timer)', () => {
    const s = fresh();
    s.run(`storeDialog('confirm', 'x')`);
    s.advance(250);
    const r = commit(s, setTitle('t_1', 'now'));
    assert.equal(r.status, 'written');
    assert.deepEqual(results(s), ['written']);
    assert.equal(s.pendingTimers(), 0);
    assert.ok(!s.events.includes('busy'));
  });

  test('with no dialog at all a commit is synchronous', () => {
    const s = fresh();
    assert.equal(commit(s, setTitle('t_1', 'now')).status, 'written');
    assert.equal(s.pendingTimers(), 0);
  });

  test('commits that wait for the settle run in the order they were made, each on the list the one before wrote', () => {
    const s = fresh();
    s.run(`storeDialog('confirm', 'x')`);
    commit(s, setTitle('t_1', 'first'), 'a:');
    commit(s, setTitle('t_1', 'second'), 'b:');
    commit(s, setTitle('t_2', 'third'), 'c:');
    assert.deepEqual(results(s), []);
    s.advance(250);
    assert.deepEqual(results(s), ['a:written', 'b:written', 'c:written']);
    assert.deepEqual(storedTitles(s), ['second', 'third']);
    assert.equal(s.pendingTimers(), 0);
  });

  test('a commit made while others wait for the settle queues behind them, also after the 250 ms (in the same drain)', () => {
    const s = fresh();
    s.run(`storeDialog('confirm', 'x')`);
    commit(s, setTitle('t_1', 'first'), 'a:');
    s.advance(250); // the drain runs at 250: the queue is empty now
    commit(s, setTitle('t_2', 'second'), 'b:');
    assert.deepEqual(results(s), ['a:written', 'b:written']);
  });

  test('a `done` that shows a dialog holds the next queued commit back for 250 ms (save-as-new\'s question, the storage-full alert)', () => {
    const s = fresh();
    s.run(`storeDialog('confirm', 'first dialog')`);
    s.run(`tasksCommit({ name: 'a', apply(list) { list[0] = patchTaskItem(list[0], { title: 'A' }); return list; }, done() { storeDialog('alert', 'after A'); (globalThis.results ||= []).push('a'); } })`);
    commit(s, setTitle('t_2', 'B'), 'b:');
    s.advance(250); // A runs, its done shows a dialog: B waits again
    assert.deepEqual(results(s), ['a']);
    assert.deepEqual(storedTitles(s), ['A', 'two']);
    assert.equal(s.events.at(-1), 'busy'); // B is still waiting
    s.advance(249);
    assert.deepEqual(results(s), ['a']);
    s.advance(1);
    assert.deepEqual(results(s), ['a', 'b:written']);
    assert.deepEqual(storedTitles(s), ['A', 'B']);
    assert.equal(s.events.at(-1), 'idle');
    assert.equal(s.pendingTimers(), 0);
  });

  test('a commit queued by a `done` that showed a dialog (a done of a commit that ran at once) waits too', () => {
    const s = fresh();
    s.run(`tasksCommit({ name: 'a', apply(list) { list[0] = patchTaskItem(list[0], { title: 'A' }); return list; }, done() { storeDialog('confirm', 'save as new?'); tasksCommit({ name: 'again', apply(list) { list[1] = patchTaskItem(list[1], { title: 'again' }); return list; }, done(r) { (globalThis.results ||= []).push('again:' + r.status); } }); } })`);
    assert.deepEqual(results(s), []);
    assert.deepEqual(storedTitles(s), ['A', 'two']);
    s.advance(250);
    assert.deepEqual(results(s), ['again:written']);
    assert.deepEqual(storedTitles(s), ['A', 'again']);
  });

  test('a mutation queued behind a seal mismatch drains the moment the Put back question is answered: the question is a dialog of the page, not a browser dialog, so no settle follows it', () => {
    const s = fresh({ putBackAnswers: null }); // the test clicks
    s.run('storeLoadBegin()');
    s.storage.map.set('hw.tasks', JSON.stringify([t('t_1', 'one'), t('t_2', 'two'), t('t_9', 'from an old tab')])); // stale seal
    commit(s, setTitle('t_1', 'mine'));
    assert.equal(s.run('storeDeciding'), true);
    s.advance(250); // the re-read: the question opens and stays open
    assert.equal(s.questions.length, 1);
    assert.equal(s.questionOpen(), true);
    assert.equal(s.run('storeDeciding'), true);
    assert.deepEqual(results(s), []);
    assert.equal(s.run('storeSettleLeft()'), 0);
    s.answer(true);
    assert.deepEqual(results(s), ['written']); // in the click's own task
    assert.equal(s.run('storeQueue.length'), 0);
    assert.equal(s.events.at(-1), 'idle');
    assert.equal(s.confirms.length, 0);
    assert.equal(s.pendingTimers(), 0);
  });

  test('a commit that waits for the settle while a decision is running drains when the decision ends, not before', () => {
    const s = fresh();
    s.run('storeLoadBegin()');
    s.storage.map.set('hw.tasks', JSON.stringify([t('t_1', 'one'), t('t_9', 'from an old tab')]));
    commit(s, setTitle('t_1', 'first'), 'a:'); // meets the mismatch: the decision starts
    s.run(`storeDialog('alert', 'x')`);
    commit(s, setTitle('t_1', 'second'), 'b:'); // behind the first, during the decision and inside the settle
    s.advance(250);
    s.advance(250);
    assert.deepEqual(results(s), ['a:written', 'b:written']);
    assert.equal(s.run('storeQueue.length'), 0);
    assert.equal(s.events.at(-1), 'idle');
    assert.equal(s.pendingTimers(), 0);
  });

  test('the queue is dropped (and the busy state ends) when the list turns out unreadable while a commit waits for the settle', () => {
    const s = fresh();
    s.run(`storeDialog('confirm', 'x')`);
    commit(s, setTitle('t_1', 'x'));
    s.storage.map.set('hw.tasks', '{"not":"a list"}');
    s.advance(250);
    assert.deepEqual(results(s), ['refused']);
    assert.equal(s.state.unreadable, true);
    assert.equal(s.stored(), '{"not":"a list"}');
    assert.equal(s.events.at(-1), 'idle');
  });

  test('a commit before the load has finished is refused at once, settle or not (the gate comes first)', () => {
    const s = loadStore({ local: sealedLocal(L), state: { loaded: false } });
    s.run(`storeDialog('confirm', 'x')`);
    assert.equal(commit(s, setTitle('t_1', 'x')).status, 'refused');
    assert.equal(s.pendingTimers(), 0);
  });
});

describe('themesCommit after a dialog', () => {
  const themes = [{ id: 'custom_a', name: 'A', vars: {} }];
  const addTheme = (id) => `(list) => { list.push({ id: ${JSON.stringify(id)}, name: ${JSON.stringify(id)}, vars: {} }); return list; }`;
  const ids = (s) => JSON.parse(s.stored(KEY)).map((x) => x.id);

  test('a theme commit within 250 ms of a dialog is queued and its `done` gets the result when it has run', () => {
    const s = loadStore({ local: { [KEY]: JSON.stringify(themes) } });
    s.run(`storeDialog('confirm', 'Delete this custom theme?')`);
    const r = s.plain(s.run(`themesCommit(${addTheme('custom_b')}, (result) => { (globalThis.themeResults ||= []).push(result.status); })`));
    assert.equal(r.status, 'queued');
    assert.deepEqual(s.log, []);
    s.advance(249);
    assert.deepEqual(s.plain(s.run('globalThis.themeResults')), undefined);
    s.advance(1);
    assert.deepEqual(s.plain(s.run('globalThis.themeResults')), ['written']);
    assert.deepEqual(ids(s), ['custom_a', 'custom_b']);
    assert.equal(s.pendingTimers(), 0);
  });

  test('it reads at the end of the settle: a theme another tab saved meanwhile is kept', () => {
    const s = loadStore({ local: { [KEY]: JSON.stringify(themes) } });
    s.run(`storeDialog('prompt', 'Enter a name')`);
    s.run(`themesCommit(${addTheme('custom_mine')})`);
    s.advance(30);
    s.storage.map.set(KEY, JSON.stringify([...themes, { id: 'custom_other', name: 'Other', vars: {} }]));
    s.advance(220);
    assert.deepEqual(ids(s), ['custom_a', 'custom_other', 'custom_mine']);
  });

  test('with no dialog in the last 250 ms it runs at once: it returns the result and calls `done` in the same step', () => {
    const s = loadStore({ local: { [KEY]: JSON.stringify(themes) } });
    const r = s.plain(s.run(`themesCommit(${addTheme('custom_b')}, (result) => { globalThis.sync = result.status; })`));
    assert.equal(r.status, 'written');
    assert.equal(s.run('globalThis.sync'), 'written');
    s.run(`storeDialog('alert', 'x')`);
    s.advance(250);
    assert.equal(s.plain(s.run(`themesCommit(${addTheme('custom_c')})`)).status, 'written');
    assert.equal(s.pendingTimers(), 0);
  });

  test('commits run in order, and a `done` that shows a dialog holds the next one back for 250 ms; a throwing patch does not stop the queue', () => {
    const s = loadStore({ local: { [KEY]: JSON.stringify(themes) } });
    s.run(`storeDialog('confirm', 'x')`);
    s.run(`themesCommit(${addTheme('custom_1')}, () => { storeDialog('alert', 'saved'); (globalThis.order ||= []).push(1); })`);
    s.run(`themesCommit(() => { throw new Error('bug in a patch'); }, () => { (globalThis.order ||= []).push('never'); })`);
    s.run(`themesCommit(${addTheme('custom_2')}, () => { (globalThis.order ||= []).push(2); })`);
    s.advance(250); // the first runs, then waits out its own alert
    assert.deepEqual(s.plain(s.run('globalThis.order')), [1]);
    assert.deepEqual(ids(s), ['custom_a', 'custom_1']);
    assert.throws(() => s.advance(250), /bug in a patch/); // surfaced, not swallowed
    assert.deepEqual(s.plain(s.run('globalThis.order')), [1, 2]);
    assert.deepEqual(ids(s), ['custom_a', 'custom_1', 'custom_2']);
  });
});

describe('every dialog of js/ goes through storeDialog', () => {
  /**
   * The calls of `confirm(`, `alert(` and `prompt(` in the code of a source: comments, strings and template text are blanked
   * (the code inside a template's ${ } stays). A method call on another object (`x.confirm(`) isn't one; `window.` and
   * `globalThis.` are. Returns [{ line, call }].
   */
  function dialogCalls(src) {
    const out = [];
    let code = '';
    let state = 'code'; // code | line | block | single | double | template | regex
    let inClass = false; // inside [...] of a regular expression
    const braces = []; // an open `${` of a template: the depth of its braces
    let depth = 0;
    for (let i = 0; i < src.length; i++) {
      const c = src[i];
      const n = src[i + 1];
      if (state === 'line') { if (c === '\n') { state = 'code'; code += c; } else code += ' '; continue; }
      if (state === 'block') { if (c === '*' && n === '/') { state = 'code'; code += '  '; i++; } else code += c === '\n' ? c : ' '; continue; }
      if (state === 'single' || state === 'double') {
        if (c === '\\') { code += '  '; i++; continue; }
        if ((state === 'single' && c === "'") || (state === 'double' && c === '"')) state = 'code';
        code += c === '\n' ? c : ' ';
        continue;
      }
      if (state === 'regex') {
        if (c === '\\') { code += '  '; i++; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) state = 'code';
        code += ' ';
        continue;
      }
      if (state === 'template') {
        if (c === '\\') { code += '  '; i++; continue; }
        if (c === '`') { state = 'code'; code += ' '; continue; }
        if (c === '$' && n === '{') { braces.push(depth); depth = 0; state = 'code'; code += '  '; i++; continue; }
        code += c === '\n' ? c : ' ';
        continue;
      }
      if (c === '/' && n === '/') { state = 'line'; code += '  '; i++; continue; }
      if (c === '/' && n === '*') { state = 'block'; code += '  '; i++; continue; }
      if (c === "'") { state = 'single'; code += ' '; continue; }
      if (c === '"') { state = 'double'; code += ' '; continue; }
      // a slash after one of these (or at the start) opens a regular expression, not a division
      if (c === '/' && /(^|[(,=:[!&|?{};+*%<>~-]|\breturn|\btypeof)$/.test(code.trimEnd().slice(-8))) { state = 'regex'; inClass = false; code += ' '; continue; }
      if (c === '`') { state = 'template'; code += ' '; continue; }
      if (c === '{') depth++;
      if (c === '}') {
        if (braces.length && depth === 0) { depth = braces.pop(); state = 'template'; code += ' '; continue; }
        depth--;
      }
      code += c;
    }
    assert.ok(state === 'code' || state === 'line', 'the scanner ended inside a string or a block comment (a regular expression with a quote?)');
    const re = /(?<![\w$.])(?:(?:window|globalThis)\s*\.\s*)?(confirm|alert|prompt)\s*\(/g;
    for (let m; (m = re.exec(code));) {
      out.push({ line: code.slice(0, m.index).split('\n').length, call: m[0].replace(/\s+/g, '') });
    }
    return out;
  }

  test('the scanner finds a planted call, in code and in a template expression, and ignores comments, strings and methods', () => {
    const planted = [
      'confirm("x");',
      'if (!window.confirm(`a`)) return;',
      'const s = `${alert("x")}`;',
      'x = globalThis . prompt ("a", "b");',
    ];
    for (const src of planted) assert.equal(dialogCalls(src).length, 1, src);
    const ignored = [
      '// confirm("x")',
      '/* alert("x") */ const a = 1;',
      'const s = "confirm(" + \'alert(\' + `prompt(`;',
      'foo.confirm("x"); storeUI.alert("x"); const prompt = 1; function f(confirm) { return confirm; }',
      'const t = `a ${ "alert(1)" } b`;',
    ];
    for (const src of ignored) assert.deepEqual(dialogCalls(src), [], src);
  });

  for (const classicDir of CLASSIC_DIRS) {
    test(`no file in js/ of ${classicDir} calls confirm, alert or prompt, except the three browser calls in store.js's storeUI defaults`, () => {
      const dir = path.dirname(classicPathIn(classicDir, 'js', 'store.js'));
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
      assert.ok(files.includes('app.js') && files.includes('themeSystem.js') && files.includes('triggers.js') && files.includes('utils.js') && files.includes('store.js'));
      const found = [];
      for (const f of files) {
        for (const c of dialogCalls(fs.readFileSync(path.join(dir, f), 'utf8'))) found.push(`${f}: ${c.call}`);
      }
      assert.deepEqual(found.sort(), ['store.js: globalThis.alert(', 'store.js: globalThis.confirm(', 'store.js: globalThis.prompt(', 'store.js: globalThis.prompt(']);
    });
  }
});
