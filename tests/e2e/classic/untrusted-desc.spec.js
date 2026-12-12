// The XSS corpus of renderDescription (v1.1.3, item 9) in the browser: the cards of tasks whose descriptions are the corpus (as a
// seeded list, the way an import or a hand edit would leave them), and every output parsed through an inert <template>. The unit
// tests (tests/unit/untrusted.test.js) run the same corpus through a tokenizer; these are the browser's own parser.
//
// Assertions are on the DOM's shape (desc-support.js): only the allowed elements and attributes under `.desc`, and `textContent`
// equal to the typed text where the typed text is no link and no Markdown. They are never on a flag the CSP already keeps unset.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CORPUS } from '../../helpers/desc-corpus.js';
import { boot, task } from './files-support.js';
import { descShapeProblems } from './desc-support.js';
import { tap } from './mobile-click.js';

guard();

// Typed text that is neither a link nor Markdown (no *, `, #, - or > at a line start, no URL): it must come out as exactly that text.
const PLAIN_MARKUP = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<a href="javascript:alert(1)">click</a>',
  '&lt;b&gt; &amp; &#106;avascript:',
  '"><svg onload=alert(1)>',
  "it's 5 < 6 && 7 > 3",
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<b id="b06-injected">bold</b> <img id="b06-img" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" onload="window.__b06 = 1">',
];

const CASES = CORPUS.map((description, i) => task(`t_c${i}`, `Corpus ${i}`, { description }));

test('every corpus description is drawn as the allowed elements and attributes only', async ({ page }) => {
  await boot(page, { tasks: CASES });
  await expect(page.locator('#todoList .todo-item')).toHaveCount(CASES.length);
  const problems = [];
  for (const [i, desc] of (await page.locator('#todoList .desc').all()).entries()) problems.push(...(await desc.evaluate(descShapeProblems)).map((p) => `card ${i}: ${p}`));
  expect(problems).toEqual([]);
});

test('every corpus output, parsed into an inert <template>, has only the allowed elements and attributes', async ({ page }) => {
  await boot(page, { tasks: [] });
  expect(await page.evaluate(descShapeProblems, { corpus: CORPUS })).toEqual([]);
  // the checker itself sees a problem: with a renderDescription that gives a script, an attribute on a <b>, a javascript: href and an <a> without rel (an event handler attribute would be a CSP violation even in a template)
  await page.evaluate(() => {
    window.__realRender = window.renderDescription;
    window.renderDescription = () => '<script>1</script><b title="x">b</b><a href="javascript:alert(1)" target="_blank" rel="noopener noreferrer">a</a><a href="https://a.com" target="_blank">b</a>';
  });
  const found = await page.evaluate(descShapeProblems, { corpus: ['x'] });
  await page.evaluate(() => { window.renderDescription = window.__realRender; });
  expect(found).toHaveLength(5); // the script, the attribute, the href, and the <a> without rel (two problems)
});

test('typed markup that is no link and no Markdown shows as exactly that text, with no element in it', async ({ page }) => {
  const tasks = PLAIN_MARKUP.map((description, i) => task(`t_p${i}`, `Plain ${i}`, { description }));
  await boot(page, { tasks });
  await expect(page.locator('#todoList .todo-item')).toHaveCount(tasks.length);
  for (const [i, typed] of PLAIN_MARKUP.entries()) {
    const desc = page.locator('#todoList .todo-item', { has: page.locator('.title', { hasText: new RegExp(`^Plain ${i}$`) }) }).locator('.desc');
    expect(await desc.evaluate((el) => el.textContent), typed).toBe(typed);
    expect(await desc.evaluate((el) => el.children.length), typed).toBe(0);
  }
  expect(await page.evaluate(() => window.__b06)).toBeUndefined();
});

test('the edit dialog shows the typed description, not the HTML, and a cancelled edit keeps it byte for byte', async ({ page }) => {
  const description = '<b onclick="x">bold?</b> [a](javascript:alert(1)) https://example.org/a.';
  await boot(page, { tasks: [task('t_e1', 'Edit me', { description })] });
  await tap(page.locator('#todoList .todo-item').first().locator('.edit-btn'));
  await expect(page.locator('#itemDialog')).toHaveJSProperty('open', true);
  await expect(page.locator('#descInput')).toHaveValue(description);
  await tap(page.locator('#cancelItemBtn'));
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('hw.tasks'))[0].description)).toBe(description);
});
