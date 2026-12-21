// The notes of the version that is shipped (v1.1.6, item 14). Every existing user sees `version-readmes/<major>.<minor>.md` of
// classic's VERSION once, after the update (a stored 1.0 is older, and a user with no `lastLoadedVersion` gets them too), so a
// missing or broken file would show the whole user base an error. This test checks, on the real files, that the file exists, that
// it asks to reload first, that it holds the words of the version choice exactly as index.html has them, and that it is plain
// Markdown with no HTML and no link to another origin. The readers run on planted text too, so a check that reads nothing fails.
// Since v1.3.0 the real-file checks run over every classic folder (CLASSIC_DIRS: the root and the snapshot v1/), each against
// that folder's own VERSION, version notes, index.html and ABOUT.md.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { classicVersion } from '../helpers/classic-version.js';
import { CLASSIC_DIRS, REPO_ROOT, classicPathIn } from '../helpers/paths.js';
import path from 'node:path';

/** The decoded text of an HTML fragment: the few entities the page's settings fieldset uses. */
const text = (html) => html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

/**
 * The version choice as index.html has it: { legend, labels: [text of each radio's label], hint }, read from the `<fieldset>`
 * that holds `name="classicChoice"` (a fieldset with no such radio is no answer: the function throws).
 */
export function versionChoiceOf(html) {
  for (const m of html.matchAll(/<fieldset\b[^>]*>([\s\S]*?)<\/fieldset>/gi)) {
    const body = m[1];
    if (!/name="classicChoice"/.test(body)) continue;
    const legend = /<legend\b[^>]*>([\s\S]*?)<\/legend>/i.exec(body);
    const labels = [...body.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gi)].map((l) => text(l[1]));
    const hint = /<p\b[^>]*class="[^"]*\bhint\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(body);
    if (!legend || labels.length !== 2 || !hint) throw new Error('the classicChoice fieldset has no legend, two labels and a hint');
    return { legend: text(legend[1]), labels, hint: text(hint[1]) };
  }
  throw new Error('no fieldset holds the classicChoice radios');
}

/**
 * The version choice in the words of classic 1.1 as it shipped (v1.1.4): the 1.1 notes quote it, and a user sees them once, after the
 * update. The notes are history and stay as they are; the switch-over's A12 patch (v1.3.9) changed the page's words (the legend, "Open the
 * new version", the hint) but not these notes, so the notes are checked against this frozen text, never against index.html.
 */
export const FROZEN_1_1_CHOICE = Object.freeze({
  legend: 'When the new version replaces this one:',
  labels: Object.freeze(['Move me to the new version', 'Stay on 1.1']),
  hint: "The new version isn't out yet. This choice applies to this browser only, and you can change it at any time.",
});

/** The version choice as the page has it since the A12 patch (v1.3.9). */
export const PATCHED_CHOICE = Object.freeze({
  legend: 'When I open todo.polimorph.dev in this browser:',
  labels: Object.freeze(['Open the new version', 'Stay on 1.1']),
  hint: 'This choice applies to this browser only, and you can change it at any time.',
});

/** The first line of the notes after the heading: the sentence that asks to reload (bold, and it says "reload"). */
export function firstLineOf(notes) {
  const lines = notes.split('\n').map((l) => l.trim()).filter((l) => l !== '');
  assert.match(lines[0] ?? '', /^# /, 'the first line is the heading');
  return lines[1] ?? '';
}

/** Problems of a notes text against the version choice: [] when it is as the brief says. */
export function notesProblems(notes, choice, heading) {
  const problems = [];
  if (notes.split('\n')[0] !== heading) problems.push(`the first line is not "${heading}"`);
  const first = firstLineOf(notes);
  if (!/^\*\*[^*]*\breload\b[^*]*\*\*/i.test(first)) problems.push('the line after the heading is not a bold sentence that says to reload');
  if (!/\bother open tab/i.test(first)) problems.push('the reload line does not name every other open tab');
  const plain = notes.replace(/\*\*/g, '');
  for (const label of choice.labels) if (!plain.includes(label)) problems.push(`the label "${label}" is missing`);
  if (!plain.includes(choice.legend.replace(/:$/, ''))) problems.push('the legend is missing');
  if (!plain.includes(choice.hint)) problems.push('the hint is missing');
  if (/<\/?[a-zA-Z][^>]*>/.test(notes.replace(/`[^`]*`/g, ''))) problems.push('the notes hold HTML');
  if (/[a-z][a-z0-9+.-]*:\/\//i.test(notes) || /\]\(\s*(?:\/\/|[a-z][a-z0-9+.-]*:)/i.test(notes)) problems.push('the notes link to another origin');
  if (!/^## /m.test(notes)) problems.push('no "## " section');
  return problems;
}

for (const dir of CLASSIC_DIRS) {
  const v = classicVersion(dir);
  const file = `version-readmes/${v.major}.${v.minor}.md`;

  describe(`classic in ${dir}: the notes of VERSION ${v.major}.${v.minor}`, () => {
    const exists = fs.existsSync(classicPathIn(dir, file));

    test(`${file} exists and is not empty`, () => {
      assert.ok(exists, `${dir}/${file} is missing: every user would see an error instead of the notes`);
      assert.ok(fs.statSync(classicPathIn(dir, file)).size > 500);
    });

    test('it asks first to reload, holds the version choice in the words of classic 1.1 (frozen above), and is plain Markdown', () => {
      const notes = fs.readFileSync(classicPathIn(dir, file), 'utf8');
      assert.deepEqual(notesProblems(notes, FROZEN_1_1_CHOICE, `# Version ${v.major}.${v.minor}`), []);
    });

    test('the page holds the patched version choice (v1.3.9): the new words, and the old ones only in the notes', () => {
      const choice = versionChoiceOf(fs.readFileSync(classicPathIn(dir, 'index.html'), 'utf8'));
      assert.deepEqual(choice, PATCHED_CHOICE);
      const about = fs.readFileSync(classicPathIn(dir, 'ABOUT.md'), 'utf8');
      for (const label of PATCHED_CHOICE.labels) assert.ok(about.includes(label), `About names "${label}"`);
      assert.ok(about.includes(PATCHED_CHOICE.legend), 'About names the legend');
      assert.ok(about.includes('Try the new version →'), 'About names the link');
      assert.doesNotMatch(about, /Move me to the new version|isn't out yet|replaces this one/, 'About is in the present tense');
    });

    test('the notes name the groups of what changed: safety, files and links, phones and layout, settings', () => {
      const notes = fs.readFileSync(classicPathIn(dir, file), 'utf8');
      for (const heading of [/^### Safety$/m, /^### Files and links$/m, /^### Phones and layout$/m, /^### Settings$/m]) assert.match(notes, heading);
      for (const word of [/24 hours/, /Export raw data/, /\bMax\b/, /theme editor/i]) assert.match(notes, word);
    });

    test('what the notes and About promise is what classic does (FX-2, FX-3, FX-8)', () => {
      const notes = fs.readFileSync(classicPathIn(dir, file), 'utf8');
      const about = fs.readFileSync(classicPathIn(dir, 'ABOUT.md'), 'utf8');
      // Classic 1.1 has no undo: the 24 h hold is for another open tab and the next version, so the notes never promise one.
      assert.doesNotMatch(notes, /\bundo/i, 'classic has no undo');
      assert.match(notes, /24 hours/);
      // The Put back question puts this tab's own list back (index.html's dialog), never "the old tab's list".
      assert.doesNotMatch(about, /old tab'?s list/i);
      assert.match(about, /put your own list back/i);
      // Reset sets the smaller of 5,000 and Max (js/particles.js), so About says so.
      assert.match(about, /reset\*\* for the default of 5,000 \(or for Max, if Max is lower\)/);
    });
  });
}

// Root only: the old 2.0 draft is a root file that v2.0.0 rewrites; the snapshot's copy is held equal by v1-snapshot.test.js.
describe('the 2.0 notes stay (v2.0.0 rewrites them)', () => {
  test('version-readmes/2.0.md exists at the root', () => {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'version-readmes/2.0.md')));
  });
});

describe('the readers and the verdict, on planted text', () => {
  const page = `<fieldset class="span-2 field choice-field">
      <legend>When the new version replaces this one:</legend>
      <label><input type="radio" name="classicChoice" id="classicMove" checked> <span>Move me to the new version</span></label>
      <label><input type="radio" name="classicChoice" id="classicStay"> <span>Stay on 1.1</span></label>
      <p class="hint">The new version isn&#39;t out yet. This choice applies to this browser only.</p>
    </fieldset><fieldset><legend>Other</legend></fieldset>`;
  const choice = versionChoiceOf(page);
  const good = `# Version 9.9

**Please reload this page, and reload or close every other open tab of this site.** More.

## Choosing

When the new version replaces this one:

- **Move me to the new version**
- **Stay on 1.1**

The new version isn't out yet. This choice applies to this browser only.

## What changed
- one
`;

  test('versionChoiceOf reads the legend, the two labels and the hint, and refuses a page without them', () => {
    assert.deepEqual(choice, { legend: 'When the new version replaces this one:', labels: ['Move me to the new version', 'Stay on 1.1'], hint: "The new version isn't out yet. This choice applies to this browser only." });
    assert.throws(() => versionChoiceOf('<fieldset><legend>x</legend></fieldset>'), /no fieldset holds/);
    assert.throws(() => versionChoiceOf('<fieldset><input name="classicChoice"></fieldset>'), /no legend/);
  });

  test('a good text has no problem', () => {
    assert.deepEqual(notesProblems(good, choice, '# Version 9.9'), []);
  });

  test('each of the things the brief names, taken away or changed, is a problem', () => {
    const problem = (notes) => notesProblems(notes, choice, '# Version 9.9');
    assert.ok(problem(good.replace('**Please reload this page, and reload or close every other open tab of this site.** More.', 'Nothing about tabs.')).length >= 1, 'the reload line gone');
    assert.ok(problem(good.replace('**Please reload this page, and reload or close every other open tab of this site.**', 'Please reload this page, and reload or close every other open tab of this site.')).length >= 1, 'not bold');
    assert.ok(problem(good.replace('Stay on 1.1', 'Stay on 1.0')).some((p) => /Stay on 1\.1/.test(p)), 'a label changed');
    assert.ok(problem(good.replace('When the new version replaces this one:', 'When something else happens:')).some((p) => /legend/.test(p)), 'the legend changed');
    assert.ok(problem(good.replace("isn't out yet", 'is out')).some((p) => /hint/.test(p)), 'the hint changed');
    assert.ok(problem(good + '\n<b>html</b>\n').some((p) => /HTML/.test(p)));
    assert.ok(problem(good + '\nSee https://example.test/x\n').some((p) => /another origin/.test(p)));
    assert.ok(problem(good + '\n[x](//example.test/y)\n').some((p) => /another origin/.test(p)));
    assert.ok(problem(good.replace('# Version 9.9', '# Version 9.8')).some((p) => /first line/.test(p)));
  });

  test("the reload line must come first: a reload sentence further down doesn't count", () => {
    const moved = good.replace(/\*\*Please reload[^\n]*\n\n/, '').replace('## What changed', '**Please reload and close every other open tab.**\n\n## What changed');
    assert.ok(notesProblems(moved, choice, '# Version 9.9').length >= 1);
  });
});
