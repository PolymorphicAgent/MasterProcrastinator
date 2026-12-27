// src/ui/project-md.js (v1.3.3, the brief's item 12): the project's own Markdown through the vendored `marked`, and the one check that guards it.
//
//   - `checkProjectMarkdown`: a `<`, an image, a link destination that is not http, https or a relative path (`javascript:`, `mailto:`, `data:`,
//     a hidden scheme by entity, a reference-style definition), and a clean text;
//   - `projectMarkdownToHTML`: the heading offset (capped at 6), `dropTitle` (only a first depth-1 heading), and the exact output of
//     `# T\n\n## S` at offset 2 with `dropTitle` (`<h4>S</h4>\n`);
//   - the real files: every root new-app notes file of `NOTES_MINORS` and `ABOUT.md` pass the check, start with `# `, and render with no
//     `<script`, `<img` or `on...=` (moved here from whatsnew.test.js: the function is this module's);
//   - `renderProjectMarkdown` refuses a text with a problem without naming it; `fetchNotes` takes only a minor of `NOTES_MINORS`; a fetched text is
//     cached and a failure is not.
//
// Mutations this file must fail on (shown once in a scratch copy, never committed; the progress Log names them): the offset ignored (the `h3`
// and `h6` cases), `dropTitle` dropping a `##` (the "only a depth-1 heading" case), and `lexer()` then `parser()` used without `walkTokens` (the offset
// cases fail).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { NOTES_MINORS } from '../../src/core/whatsnew.js';
import { DATA_WORDS } from '../../src/ui/data-model.js';
import { REMINDER_WORDS } from '../../src/ui/reminders-model.js';
import {
  POLICY_NAME, TEXT_DEADLINE_MS, checkProjectMarkdown, fetchAbout, fetchNotes, forgetFetched, projectMarkdownToHTML, renderProjectMarkdown,
} from '../../src/ui/project-md.js';
import { REPO_ROOT } from '../helpers/paths.js';

const read = (...parts) => fs.readFileSync(path.join(REPO_ROOT, ...parts), 'utf8');

describe('checkProjectMarkdown', () => {
  test('a clean text, http and https links, a relative link and plain punctuation give no problem', () => {
    assert.deepEqual(checkProjectMarkdown('# T\n\nText with **bold**, `code`, a list:\n- one\n- two → three\n'), []);
    assert.deepEqual(checkProjectMarkdown('[a](https://example.test/x) and [b](http://example.test/) and [c](v1/) and [d](./x.md#h) and [e](?q=1)'), []);
    assert.deepEqual(checkProjectMarkdown('Open an issue on [GitHub](https://github.com/PolymorphicAgent/MasterProcrastinator/issues).'), []);
  });

  test('a "<" anywhere is a problem (raw HTML, an autolink, a comparison)', () => {
    assert.equal(checkProjectMarkdown('<b>x</b>').length, 1);
    assert.equal(checkProjectMarkdown('<https://example.test/>').length, 1);
    assert.equal(checkProjectMarkdown('1 < 2').length, 1);
    assert.equal(checkProjectMarkdown('<!-- note -->').length, 1);
  });

  test('an image is a problem', () => {
    assert.ok(checkProjectMarkdown('![alt](img/x.png)').some((p) => /image/.test(p)));
    assert.ok(checkProjectMarkdown('text ![](https://example.test/x.png)').some((p) => /image/.test(p)));
  });

  test('a link destination with another scheme, a scheme hidden by an entity and a reference-style definition are problems', () => {
    for (const text of [
      '[a](javascript:alert(1))',
      '[a](JavaScript:alert(1))',
      '[a](mailto:someone@example.test)',
      '[a](data:text/html,x)',
      '[a](vbscript:x)',
      '[a](java&#115;cript:alert(1))',
      '[a](blob:https://example.test/x)',
      '[a][r]\n\n[r]: javascript:alert(1)',
      '[a](\\\\host\\share)',
    ]) {
      assert.ok(checkProjectMarkdown(text).some((p) => /link destination/.test(p)), text);
    }
  });

  test('a problem never holds the text it found', () => {
    for (const p of checkProjectMarkdown('<SECRET> ![SECRET](x) [SECRET](javascript:SECRET)')) assert.doesNotMatch(p, /SECRET/);
  });

  test('a non-string is a TypeError naming the function', () => {
    assert.throws(() => checkProjectMarkdown(null), { name: 'TypeError', message: /checkProjectMarkdown: text/ });
  });
});

describe('projectMarkdownToHTML', () => {
  test('headings move down by the offset and stop at 6', () => {
    assert.equal(projectMarkdownToHTML('# T', { headingOffset: 0 }), '<h1>T</h1>\n');
    assert.equal(projectMarkdownToHTML('# T', { headingOffset: 2 }), '<h3>T</h3>\n');
    assert.equal(projectMarkdownToHTML('## S', { headingOffset: 2 }), '<h4>S</h4>\n');
    assert.equal(projectMarkdownToHTML('### S\n\n###### Z', { headingOffset: 3 }), '<h6>S</h6>\n<h6>Z</h6>\n');
    assert.equal(projectMarkdownToHTML('## S'), '<h2>S</h2>\n');
  });

  test('dropTitle drops only a first depth-1 heading', () => {
    assert.equal(projectMarkdownToHTML('# T\n\ntext', { dropTitle: true }), '<p>text</p>\n');
    assert.equal(projectMarkdownToHTML('\n\n# T\n\ntext', { dropTitle: true }), '<p>text</p>\n');
    assert.equal(projectMarkdownToHTML('## S\n\ntext', { dropTitle: true }), '<h2>S</h2>\n<p>text</p>\n');
    assert.equal(projectMarkdownToHTML('text\n\n# T', { dropTitle: true }), '<p>text</p>\n<h1>T</h1>\n');
    assert.equal(projectMarkdownToHTML('# T\n\n# U', { dropTitle: true }), '<h1>U</h1>\n');
    assert.equal(projectMarkdownToHTML('# T', { dropTitle: false }), '<h1>T</h1>\n');
  });

  test('"# T\\n\\n## S" at offset 2 with dropTitle is exactly "<h4>S</h4>\\n" (the title is dropped at its source depth, before the offset)', () => {
    assert.equal(projectMarkdownToHTML('# T\n\n## S', { headingOffset: 2, dropTitle: true }), '<h4>S</h4>\n');
  });

  test('lists, bold and code render as the project writes them; a link keeps its destination', () => {
    assert.equal(projectMarkdownToHTML('- **a** `b`\n- [c](v1/)'), '<ul>\n<li><strong>a</strong> <code>b</code></li>\n<li><a href="v1/">c</a></li>\n</ul>\n');
  });

  test('a bad argument is a TypeError naming the function', () => {
    assert.throws(() => projectMarkdownToHTML(1), { name: 'TypeError', message: /projectMarkdownToHTML: text/ });
    assert.throws(() => projectMarkdownToHTML('x', { headingOffset: 6 }), { name: 'TypeError', message: /headingOffset/ });
    assert.throws(() => projectMarkdownToHTML('x', { headingOffset: -1 }), { name: 'TypeError', message: /headingOffset/ });
    assert.throws(() => projectMarkdownToHTML('x', { dropTitle: 'yes' }), { name: 'TypeError', message: /dropTitle/ });
  });
});

describe('the project\'s own files', () => {
  const notes = NOTES_MINORS.map((m) => [`version-readmes/${m}.md`, read('version-readmes', `${m}.md`)]);
  const files = [['ABOUT.md', read('ABOUT.md')], ...notes];

  test('every new-app notes file of NOTES_MINORS and ABOUT.md pass checkProjectMarkdown and start with "# "', () => {
    assert.ok(notes.length >= 1, 'it reads at least the 1.3 notes');
    for (const [name, text] of files) {
      assert.deepEqual(checkProjectMarkdown(text), [], name);
      assert.ok(text.startsWith('# '), `${name} starts with a title`);
    }
  });

  test('each renders with no script, image or event handler, under the offsets the dialogs use', () => {
    for (const [name, text] of files) {
      for (const opts of [{ headingOffset: 1, dropTitle: true }, { headingOffset: 2 }]) {
        const html = projectMarkdownToHTML(text, opts);
        assert.ok(html.length > 20, name);
        assert.doesNotMatch(html, /<script|<img|<iframe|\son[a-z]+\s*=/i, name);
        assert.doesNotMatch(html, /href="(?!https?:|v1\/|[a-z0-9./#?-]+")/i, `${name}: every href is http, https or relative`);
      }
    }
  });

  test('the root ABOUT.md (the new app\'s, since the switch-over) names no next.html and mentions the Always open classic switch', () => {
    const about = read('ABOUT.md');
    assert.doesNotMatch(about, /next\.html/);
    assert.match(about, /\*\*Always open classic\*\*/);
    assert.match(about, /\*\*Try the new version →\*\*/);
  });

  test('ABOUT at offset 1 with its title dropped has h3 sections and no h1 or h2; the notes at offset 2 keep a title as h3', () => {
    const about = projectMarkdownToHTML(read('ABOUT.md'), { headingOffset: 1, dropTitle: true });
    assert.match(about, /<h3>The new version<\/h3>/);
    assert.doesNotMatch(about, /<h[12]>/);
    const whatsnew = projectMarkdownToHTML(read('version-readmes', '1.3.md'), { headingOffset: 2 });
    assert.match(whatsnew, /^<h3>Version 1\.3<\/h3>/);
    assert.match(whatsnew, /<h4>Themes<\/h4>/);
    const editor = projectMarkdownToHTML(read('version-readmes', '1.6.md'), { headingOffset: 2 });
    assert.match(editor, /^<h3>Version 1\.6<\/h3>/);
    assert.match(editor, /<h4>Theme editor<\/h4>/);
  });

  test('ABOUT and the 1.6 notes say what forced dark colors do (v1.6.1)', () => {
    assert.match(read('ABOUT.md'), /^- If your browser forces dark colors .*Settings ⚙️ › Appearance\*\* says so\.$/m);
    const notes16 = projectMarkdownToHTML(read('version-readmes', '1.6.md'), { headingOffset: 2 });
    assert.match(notes16, /<h4>Forced dark mode<\/h4>/);
    assert.match(read('version-readmes', '1.6.md'), /Nothing stored changes/);
  });

  // Changes on purpose in v1.7.1: a fourth section, "Offline".
  test('the 1.7 notes render their four sections under the dialog\'s offset (v1.7.0)', () => {
    const notes17 = projectMarkdownToHTML(read('version-readmes', '1.7.md'), { headingOffset: 2 });
    assert.match(notes17, /^<h3>Version 1\.7<\/h3>/);
    for (const heading of ['A new version', 'Offline', 'The last check', 'Installing']) assert.ok(notes17.includes(`<h4>${heading}</h4>`), heading);
    assert.match(read('version-readmes', '1.7.md'), /An app installed from Safari starts empty: export your tasks first, then import them in it\./);
  });

  // v1.7.1 (the service worker, brief item 8): a refresh no longer brings a new build, and both texts say so in the same words; an
  // installed app is told to open once while connected; a Reload reaches every tab, and one with a dialog waits.
  test('ABOUT and the 1.7 notes say what changed with the worker: every tab reloads, a refresh brings nothing new, and it opens offline', () => {
    for (const name of [['ABOUT.md'], ['version-readmes', '1.7.md']]) {
      const text = read(...name);
      const what = name.join('/');
      assert.ok(text.includes('Refreshing the page no longer brings the new version: press Reload, or close every tab of the site and open it again.'), what);
      assert.ok(text.includes('every open tab of the site'), what);
      assert.ok(text.includes('**Update ready — reloads when you close this**'), what);
      assert.match(text, /After one visit, the app opens without a connection/, what);
      assert.match(text, /An installed app too: open it once while connected\./, what);
      assert.doesNotMatch(text, /doesn't reload over a dialog|while your device is offline|\*\*Reload\*\* takes it/, what);
    }
  });

  // v1.8.3: the two texts name the setting as the Notifications tab labels it.
  test('ABOUT and the 1.8 notes call the time for items without one by its label (v1.8.3)', () => {
    for (const name of [['ABOUT.md'], ['version-readmes', '1.8.md']]) {
      const text = read(...name);
      const what = name.join('/');
      assert.doesNotMatch(text, /used for items without one/, what);
      assert.ok(text.includes(`the **${REMINDER_WORDS.allDayLabel}**, used for items without a time`), what);
    }
  });

  // The privacy promise (v1.7.0, the brief's item 9; SEC-9): the same words in ABOUT (the About tab and the first visit) and in README. Whitespace is folded, so a
  // rewrap is no change. v1.8.2 and v1.9.1 change it on purpose.
  const PROMISE = 'Your tasks stay in this browser. The app checks this site for updates: when you open it, when you come back to it, and every 20 minutes. '
    + 'A check asks for one small file and sends nothing of yours. Your browser keeps a copy of the app\'s own files, so it opens without a connection, and downloads a new copy when there is a new version. '
    // Changes on purpose in v1.9.1 (v1.8.2 had one feature): reminders and feedback, in roadmap section 5's words
    + 'Two features send something of yours, each only when you choose it: '
    + '- **Reminders,** while they are on: due times, titles only if you choose, and your ntfy topic. They are stored on the reminder server and delivered through ntfy.sh, '
    + 'where anyone who knows the topic can read them. Turning reminders off deletes this device\'s data from the reminder server. '
    + '- **Feedback,** when you press Send: exactly what its preview shows, and how many seconds the form was open, which is checked and not kept. '
    + 'A report is kept on the owner\'s server for up to a year (30 days once handled), and the owner\'s alert names only its kind. '
    + 'Both see your network address, used only in memory to limit abuse and never stored. '
    + 'The site is served through Cloudflare, which carries this traffic. The server keeps no access logs.';
  const folded = (text) => text.replace(/\s+/g, ' ');

  /** What stands under a file's "Privacy" heading, up to the next section. */
  const privacyOf = (name) => {
    const [, after, more] = read(name).split('\n## Privacy\n');
    assert.ok(after !== undefined && more === undefined, `${name} has one Privacy section`);
    return after.split(/\n## /)[0].trim();
  };

  // Equality, so that an added sentence fails too: ABOUT's section is the promise and nothing else; README's goes on after its first three blocks.
  test('ABOUT and README carry the privacy promise, word for word and with nothing added, under a "Privacy" heading', () => {
    assert.equal(folded(privacyOf('ABOUT.md')), PROMISE, 'ABOUT.md: the whole section');
    assert.equal(folded(privacyOf('README.md').split(/\n\s*\n/).slice(0, 3).join('\n\n')), PROMISE, 'README.md: its first three blocks (a paragraph, the list, a paragraph)');
  });

  test('ABOUT has Privacy right after "Before you start", where a first visit sees it', () => {
    const headings = read('ABOUT.md').match(/^## .+$/gm);
    assert.equal(headings[headings.indexOf('## Before you start') + 1], '## Privacy');
    assert.ok(headings.includes('## Updates'));
  });

  test('README has lost its outdated privacy sentences, and keeps the one on Cloudflare\'s blocked script', () => {
    const readme = folded(read('README.md'));
    assert.doesNotMatch(readme, /sends nothing anywhere/);
    assert.doesNotMatch(readme, /The live site serves 1\.1/);
    // Changes on purpose in v1.9.1 (v1.8.2's named reminders only): feedback leaves the device too, on a press of Send
    assert.match(readme, /so nothing of yours leaves your device unless you turn on reminders or send feedback\./);
    assert.match(readme, /Feedback is sent only when you press Send, and its preview shows what goes out\./);
    assert.doesNotMatch(readme, /Feedback in 2\.0/);
    assert.doesNotMatch(readme, /Reminders and feedback in 2\.0/);
    assert.match(readme, /Content Security Policy blocks it, so it never loads and nothing is sent\./);
  });

  test('ABOUT says nothing is sent unless reminders are on or feedback is sent, has a Reminders section with its two warnings, and no longer says sending starts in 1.8 (v1.8.2)', () => {
    const about = read('ABOUT.md');
    assert.equal(about.split('\n')[1], 'A task manager that runs entirely in your browser. Your tasks and attachments are stored on this device, and nothing of yours is sent anywhere unless you turn on reminders or send feedback.');
    assert.doesNotMatch(about, /starts in version 1\.8/);
    const section = about.split('\n## Reminders\n')[1]?.split('\n## ')[0] ?? '';
    for (const line of [
      'Turn reminders off before you clear this browser\'s data: the server can\'t know you did, and goes on until it forgets this device, 30 days after the app last reached it '
        + 'or a day after your last reminder, whichever is later. **Forget** on another device with the same key stops it at once.',
      'If you turn them off while you\'re offline, open this version once more when you\'re connected: the data is deleted then.',
    ]) assert.ok(section.includes(`\n- ${line}\n`), line);
    for (const word of ['**Settings ⚙️ › Notifications**', 'ntfy topic', 'Unlock', '**Pause**', '**Turn reminders off**', 'until your next visit']) assert.ok(section.includes(word), word);
  });

  // v1.9.1: the form has a Send, and no text of the site says that it sends nothing.
  test('ABOUT and the 1.9 notes describe Send, and neither still says that Send feedback sends nothing (v1.9.1)', () => {
    const found = read('ABOUT.md').split('\n## Found a bug or have an idea?\n')[1]?.split('\n## ')[0] ?? '';
    for (const words of [
      '**Send** passes it to the site\'s owner, exactly as **Show the report** shows it (see **Privacy**).',
      '**Copy report** and **Download** give it to you to pass on yourself, and they work when it can\'t be sent.',
      'so read the report before you send it or pass it on.',
    ]) assert.ok(found.includes(words), words);
    const notes19 = read('version-readmes', '1.9.md');
    for (const words of [
      'Nothing is sent until you press **Send**.',
      'what **Show the report** shows, and how many seconds the form was open, which is checked and not kept.',
      'The report is kept on the owner\'s server for up to a year (30 days once handled).',
      'If a report can\'t be sent, the form says why and keeps what you typed.',
      'so read the report before you send it or pass it on.',
      'If you close the form before you send, copy or download it,',
    ]) assert.ok(notes19.includes(words), words);
    for (const name of [['ABOUT.md'], ['README.md'], ['version-readmes', '1.9.md']]) assert.doesNotMatch(read(...name), /feedback sends nothing/i, name.join('/'));
  });

  test('ABOUT says an app installed from Safari starts empty, in the words of the Data tab (v1.7.0)', () => {
    const last = 'An app installed from Safari starts empty: export your tasks first, then import them in it.';
    assert.ok(DATA_WORDS.safariLine.endsWith(` ${last}`));
    assert.match(read('ABOUT.md'), /^- .*Safari may delete this site's data after 7 days.* An app installed from Safari starts empty: export your tasks first, then import them in it\.$/m);
  });

  test('ABOUT describes the theme editor and no longer sends a theme\'s author to the classic version (v1.6.0)', () => {
    const about = read('ABOUT.md');
    assert.match(about, /\*\*Theme editor\*\*/);
    assert.match(about, /\*\*Save as custom theme\*\*/);
    assert.doesNotMatch(about, /coming in 1\.6|arrives in version 1\.6|Editing arrives|use the classic version for now/);
  });
});

describe('renderProjectMarkdown', () => {
  test('a text with a problem is a TypeError that names the function and never the text, before the page is touched', () => {
    const touched = [];
    const doc = { createElement: (tag) => { touched.push(tag); return {}; } };
    for (const text of ['<b>SECRET</b>', '![SECRET](x)', '[SECRET](javascript:x)']) {
      assert.throws(() => renderProjectMarkdown(doc, text), (e) => e instanceof TypeError && /renderProjectMarkdown/.test(e.message) && !/SECRET/.test(e.message));
    }
    assert.deepEqual(touched, []);
  });

  test('a bad doc is a TypeError', () => {
    assert.throws(() => renderProjectMarkdown(null, 'x'), { name: 'TypeError', message: /renderProjectMarkdown: doc/ });
  });

  test('the policy is named mp-md', () => {
    assert.equal(POLICY_NAME, 'mp-md');
  });
});

describe('fetchAbout and fetchNotes', () => {
  const realFetch = globalThis.fetch;
  let calls;
  const answer = (status, body) => ({ status, ok: status === 200, text: async () => body });
  beforeEach(() => {
    calls = [];
    forgetFetched();
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test('each asks for its own relative path and resolves the text of a 200', async () => {
    globalThis.fetch = async (url) => { calls.push(url); return answer(200, `text of ${url}`); };
    assert.equal(await fetchAbout(), 'text of ABOUT.md');
    assert.equal(await fetchNotes('1.3'), 'text of version-readmes/1.3.md');
    assert.deepEqual(calls, ['ABOUT.md', 'version-readmes/1.3.md']);
  });

  test('a success is cached per page: the second call asks nothing', async () => {
    globalThis.fetch = async (url) => { calls.push(url); return answer(200, 'x'); };
    await fetchAbout();
    await fetchAbout();
    await fetchNotes('1.3');
    await fetchNotes('1.3');
    assert.equal(calls.length, 2);
  });

  test('a failure rejects and is not cached: a later call asks again', async () => {
    let status = 500;
    globalThis.fetch = async (url) => { calls.push(url); return answer(status, 'x'); };
    await assert.rejects(fetchAbout());
    await assert.rejects(fetchNotes('1.3'));
    status = 200;
    assert.equal(await fetchAbout(), 'x');
    assert.equal(await fetchNotes('1.3'), 'x');
    assert.equal(calls.length, 4);
  });

  test('a rejected fetch (a network error) rejects too, and is not cached', async () => {
    globalThis.fetch = async () => { throw new TypeError('network'); };
    await assert.rejects(fetchAbout());
    globalThis.fetch = async () => answer(200, 'ok');
    assert.equal(await fetchAbout(), 'ok');
  });

  test('a status other than 200 (a 204, a 304 answered to a plain fetch, a 404) rejects', async () => {
    for (const status of [204, 304, 404]) {
      forgetFetched();
      globalThis.fetch = async () => answer(status, 'x');
      await assert.rejects(fetchAbout(), String(status));
    }
  });

  test('a request that never answers is abandoned at the deadline, for each file, and is not cached (v1.7.0)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const signals = [];
    // As a browser's fetch: it settles only when the signal aborts it.
    globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
      signals.push(signal);
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    for (const request of [() => fetchAbout(), () => fetchNotes('1.3')]) {
      let ended = false;
      const done = assert.rejects(request()).then(() => { ended = true; });
      t.mock.timers.tick(TEXT_DEADLINE_MS - 1);
      for (let i = 0; i < 10; i++) await null;
      assert.equal(ended, false);
      assert.equal(signals.at(-1).aborted, false);
      t.mock.timers.tick(1);
      assert.equal(signals.at(-1).aborted, true);
      await done;
    }
    assert.equal(TEXT_DEADLINE_MS, 10_000);
    globalThis.fetch = async () => answer(200, 'ok');
    assert.equal(await fetchAbout(), 'ok');
  });

  test('fetchNotes takes only a minor of NOTES_MINORS: anything else is a TypeError at once, and nothing is asked', () => {
    globalThis.fetch = async (url) => { calls.push(url); return answer(200, 'x'); };
    for (const bad of ['1.2', '9.9', '', '../1.3', '1.3 ', 1.3, null, undefined, '2.1']) { // Changes on purpose in v2.0.0: '2.0' has notes, '2.1' is the unknown minor
      assert.throws(() => fetchNotes(bad), { name: 'TypeError', message: /fetchNotes: minor/ });
    }
    assert.deepEqual(calls, []);
  });
});
