// src/core/time.js and src/core/markdown.js in the browser's own engines (v1.2.0, brief item 12). The unit tests run them in Node; this
// spec runs them in Chromium, Firefox and WebKit, because Node's URL parser is not Firefox's or WebKit's, Date's rule for a time that
// does not exist or happens twice runs in each engine's own code, and the 200 ms budget is each engine's own.
//
// The page is a dev-only harness (tests/harness/time-markdown.html): it imports both modules from /src/core/ under classic's CSP
// (`script-src 'self'` allows a same-origin module) and puts their namespaces on window.__core = { time, md }. It uses no storage.
//
//   names        the export names of both modules are exactly the lists of the brief (items 2 to 7), nothing else, no default
//   parity       links in this engine are classic's links in this engine: classic's js/untrusted.js is added to the page, each input's
//                classic HTML is parsed in an inert <template>, and its anchors are compared with v2's link tokens (item 8's rule)
//   zones        the DST cases of time-dst.test.js for New York, London and Santiago, with the same Date.UTC constants, after a
//                self-check that the zone took effect (a zone that did not would silently be UTC)
//   perf         each shape of tests/helpers/md-check.js PERF_SHAPES parses in under 200 ms (fastest of three after a warm-up); the one
//                test of the file tagged @timing, so it runs in the one-worker pass
//
// Projects: desktop, tablet and mobile run every test; firefox and webkit run the @smoke ones (all four tags carry it); the timing
// pass runs the perf test in each of them.

import { expect, test } from '@playwright/test';
import { guard } from '../../helpers/guard.js';
import { CORPUS } from '../../helpers/desc-corpus.js';
import { MD_CORPUS_EXTRA } from '../../helpers/md-corpus.js';
import { PERF_SHAPES, drawStrings } from '../../helpers/md-check.js';
import { CLASSIC_URL, classicUrl } from '../../helpers/urls.js';

guard();

// Changes on purpose in v1.5.0 (item 1): `formatShortTime` joins time.js (35 names).
const TIME_NAMES = [
  'DEFAULT_ALL_DAY_TIME', 'MONTH_NAMES', 'MONTH_NAMES_SHORT', 'WEEKDAY_NAMES_SHORT',
  'addDays', 'allDayTimeOf', 'dateOfDayNumber', 'dayNumber', 'daysBetween', 'daysFrom', 'daysInMonth', 'dueInstant', 'dueState', 'eventEndInstant',
  'formatDate', 'formatMonthTitle', 'formatShortDate', 'formatShortTime', 'formatTime', 'formatTimeRange', 'formatWeekRange', 'formatWeekdayDate',
  'instantOf', 'isDate', 'isTime', 'localDate', 'localTime', 'monthGrid', 'monthOf', 'reminderInstant', 'relativeDue', 'shiftMonth',
  'weekDates', 'weekStart', 'weekday',
].sort();
const MD_NAMES = ['LINK_DISPLAY_MAX', 'TRAILING_PUNCTUATION', 'isSafeLinkURL', 'linkDisplayText', 'parseMarkdown', 'trimBareURL'].sort();

/** Open the harness page and wait for its module to have run. */
async function openHarness(page) {
  await page.goto('/tests/harness/time-markdown.html'); // a dev-only page (specs-grep allows this form)
  await expect(page.locator('#status')).toHaveText('ready');
}

test('the page loads both modules with no console error, and they export exactly the names of the brief', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  const names = await page.evaluate(() => ({
    time: Object.keys(window.__core.time).sort(),
    md: Object.keys(window.__core.md).sort(),
  }));
  expect(names.time).toEqual(TIME_NAMES);
  expect(names.md).toEqual(MD_NAMES);
  expect(names.time).not.toContain('default');
  expect(names.md).not.toContain('default');
  expect(TIME_NAMES.length).toBe(35);
});

// ---------- parity with classic's links, in this engine ----------

const PIECES = ['https://', 'http://', 'HTTPS://', 'a.com', 'b.org/x', '/', '[', ']', '(', ')', '](', '.', ',', ';', ':', '!', '?', "'", '"', '*', '`', ' ', '\t', '\n', '\r', '- ', '\n- ', '\n* ',
  'x', 'é', '@', 'user:pw@', 'javascript:', '%', '#', '?', '\\', '[::1]'];

test('links in this engine are classic\'s links in this engine', { tag: '@smoke' }, async ({ page }) => {
  await openHarness(page);
  // classic's own file, from the classic folder (the switch-over moves the folder in urls.js, not here)
  await page.addScriptTag({ url: new URL(classicUrl('js/untrusted.js'), new URL(CLASSIC_URL, page.url()).href).href });
  const corpus = [...CORPUS, ...MD_CORPUS_EXTRA];
  const drawn = drawStrings({ seed: 0x11a9e, count: 2000, pieces: PIECES, maxLength: 40 });

  // The same comparison as markdown-parity.test.js, with the browser's DOM for classic's anchors: the same number of links in the same
  // order; for each pair, token.href === new URL(typed).href and token.text === the typed text of the anchor, or linkDisplayText(typed)
  // when the anchor shows its own URL.
  const compare = (inputs) => page.evaluate((list) => {
    const { md } = window.__core;
    const FFFD = String.fromCharCode(0xfffd);
    const seen = (s) => s.split(String.fromCharCode(0xe000)).join(FFFD).split(String.fromCharCode(0xe001)).join(FFFD);
    const linksOf = (tokens, out) => {
      for (const t of tokens) {
        if (t.type === 'link') out.push(t);
        else if (t.children) linksOf(t.children, out);
      }
      return out;
    };
    let links = 0;
    const problems = [];
    for (const input of list) {
      const text = seen(input);
      const html = renderDescription(text); // classic's, a global of the script just added
      const template = document.createElement('template'); // inert: nothing in it runs or loads
      template.innerHTML = html;
      const anchors = [...template.content.querySelectorAll('a')];
      const ours = linksOf(md.parseMarkdown(text), []);
      if (anchors.length !== html.split('<a ').length - 1) problems.push(`${JSON.stringify(input)}: an anchor of another shape in ${html}`);
      else if (anchors.length !== ours.length) problems.push(`${JSON.stringify(input)}: ${ours.length} links, classic ${anchors.length}`);
      else {
        anchors.forEach((a, i) => {
          const typed = a.getAttribute('href');
          const label = a.textContent;
          let want;
          try { want = new URL(typed).href; } catch (err) { want = `new URL refused ${typed}`; }
          if (ours[i].href !== want) problems.push(`${JSON.stringify(input)}: link ${i} href ${ours[i].href} vs ${want}`);
          const wantText = label === typed ? md.linkDisplayText(typed) : label;
          if (ours[i].text !== wantText) problems.push(`${JSON.stringify(input)}: link ${i} text ${JSON.stringify(ours[i].text)} vs ${JSON.stringify(wantText)}`);
        });
        links += anchors.length;
      }
      if (problems.length >= 5) break;
    }
    return { links, problems };
  }, inputs);

  const fixed = await compare(corpus);
  expect(fixed.problems).toEqual([]);
  expect(fixed.links).toBeGreaterThan(50); // the corpora hold 103 links when written (about half is the bound): a scanner that stops finding links fails
  const random = await compare(drawn);
  expect(random.problems).toEqual([]);
  expect(random.links).toBeGreaterThan(400); // 812 when written
});

// ---------- the DST cases, in this engine's own Date ----------

/**
 * Run cases in the page. A case is [label, steps, want]: the first step calls `time[name](...args)`, each later step calls
 * `time[name](previousResult, ...args)`. The result is compared with `want` (a number, a string or null).
 */
async function run(page, cases) {
  const got = await page.evaluate((list) => {
    const { time } = window.__core;
    return list.map(([label, steps]) => {
      let value;
      steps.forEach(([name, ...args], i) => { value = i === 0 ? time[name](...args) : time[name](value, ...args); });
      return [label, value];
    });
  }, cases);
  expect(got).toEqual(cases.map(([label, , want]) => [label, want]));
}

/** The zone's self-check: the offsets of two known instants. An unknown zone silently becomes UTC, so this fails, not skips. */
async function selfCheck(page, tz, offsets) {
  const got = await page.evaluate(() => [new Date(2026, 0, 15, 12).getTimezoneOffset(), new Date(2026, 6, 15, 12).getTimezoneOffset()]);
  expect(got, `the zone ${tz} did not take effect`).toEqual(offsets);
}

test.describe('New York', () => {
  test.use({ timezoneId: 'America/New_York' });

  test('spring forward, fall back, and a reminder a day before', { tag: '@smoke' }, async ({ page }) => {
    await openHarness(page);
    await selfCheck(page, 'America/New_York', [300, 240]);
    await run(page, [
      ['02:30 on the spring day is 03:30 EDT', [['instantOf', '2026-03-08', '02:30']], Date.UTC(2026, 2, 8, 7, 30)],
      ['its local time', [['instantOf', '2026-03-08', '02:30'], ['localTime']], '03:30'],
      ['its local date', [['instantOf', '2026-03-08', '02:30'], ['localDate']], '2026-03-08'],
      ['01:59 is before the gap', [['instantOf', '2026-03-08', '01:59']], Date.UTC(2026, 2, 8, 6, 59)],
      ['01:30 on the fall day is the earlier one', [['instantOf', '2026-11-01', '01:30']], Date.UTC(2026, 10, 1, 5, 30)],
      ['02:00 on the fall day', [['instantOf', '2026-11-01', '02:00']], Date.UTC(2026, 10, 1, 7, 0)],
      ['1 day before 2026-03-08 at 09:00', [['reminderInstant', '2026-03-08', '', 1440, '09:00']], Date.UTC(2026, 2, 7, 14)],
      ['1 day before 2026-11-01 at 09:00', [['reminderInstant', '2026-11-01', '', 1440]], Date.UTC(2026, 9, 31, 13)],
      ['7 days before 2026-03-10 at 09:00', [['reminderInstant', '2026-03-10', '', 10080]], Date.UTC(2026, 2, 3, 14)],
      ['1 hour before 03:30 on the spring day is elapsed time', [['reminderInstant', '2026-03-08', '03:30', 60]], Date.UTC(2026, 2, 8, 6, 30)],
      ['its local time', [['reminderInstant', '2026-03-08', '03:30', 60], ['localTime']], '01:30'],
      ['an all-day due uses 09:00', [['dueInstant', '2026-01-15', '', undefined]], Date.UTC(2026, 0, 15, 14, 0)],
      ['a year below 100 stays itself', [['instantOf', '0050-06-15', '12:00'], ['localDate']], '0050-06-15'],
      ['a day count ignores a 23-hour day', [['daysBetween', '2026-03-07', '2026-03-09']], 2],
      ['and a 25-hour one', [['daysBetween', '2026-10-31', '2026-11-02']], 2],
      ['due tomorrow across the spring day', [['relativeDue', '2026-03-09', '2026-03-08']], 'due tomorrow'],
    ]);
  });
});

test.describe('London', () => {
  test.use({ timezoneId: 'Europe/London' });

  test('spring forward, fall back, and a reminder a day before', { tag: '@smoke' }, async ({ page }) => {
    await openHarness(page);
    await selfCheck(page, 'Europe/London', [0, -60]);
    await run(page, [
      ['01:30 on the spring day is 02:30 BST', [['instantOf', '2026-03-29', '01:30']], Date.UTC(2026, 2, 29, 1, 30)],
      ['its local time', [['instantOf', '2026-03-29', '01:30'], ['localTime']], '02:30'],
      ['01:30 on the fall day is the earlier one', [['instantOf', '2026-10-25', '01:30']], Date.UTC(2026, 9, 25, 0, 30)],
      ['02:00 on the fall day', [['instantOf', '2026-10-25', '02:00']], Date.UTC(2026, 9, 25, 2, 0)],
      ['1 day before 2026-03-29 at 09:00', [['reminderInstant', '2026-03-29', '', 1440, '09:00']], Date.UTC(2026, 2, 28, 9)],
      ['1 day before 2026-03-30 at 09:00', [['reminderInstant', '2026-03-30', '', 1440, '09:00']], Date.UTC(2026, 2, 29, 8)],
      ['1 day before 2026-10-26 at 09:00', [['reminderInstant', '2026-10-26', '', 1440, '09:00']], Date.UTC(2026, 9, 25, 9)],
      ['1 hour before 02:30 on the spring day', [['reminderInstant', '2026-03-29', '02:30', 60]], Date.UTC(2026, 2, 29, 0, 30)],
    ]);
  });
});

test.describe('Santiago', () => {
  test.use({ timezoneId: 'America/Santiago' });

  test('a midnight that does not exist and a midnight that happens twice', { tag: '@smoke' }, async ({ page }) => {
    await openHarness(page);
    await selfCheck(page, 'America/Santiago', [180, 240]);
    await run(page, [
      ['00:00 on 2026-09-06 does not exist and is 01:00', [['instantOf', '2026-09-06', '00:00'], ['localTime']], '01:00'],
      ['it is still on 2026-09-06', [['instantOf', '2026-09-06', '00:00'], ['localDate']], '2026-09-06'],
      ['23:30 on 2026-04-04', [['instantOf', '2026-04-04', '23:30']], Date.UTC(2026, 3, 5, 2, 30)],
      ['00:00 on 2026-04-05 (twice) is the earlier one', [['instantOf', '2026-04-05', '00:00'], ['localTime']], '00:00'],
      ['1 day before 2026-09-07 at 00:00 keeps the wall-clock time', [['reminderInstant', '2026-09-07', '', 1440, '00:00'], ['localTime']], '01:00'],
      ['and its date', [['reminderInstant', '2026-09-07', '', 1440, '00:00'], ['localDate']], '2026-09-06'],
    ]);
  });
});

// ---------- the 200 ms budget ----------

test('every pathological shape parses in under 200 ms (the fastest of three, after a warm-up)', { tag: ['@smoke', '@timing'] }, async ({ page }) => {
  test.setTimeout(150_000);
  await openHarness(page);
  expect(PERF_SHAPES.length).toBe(36);
  const results = await page.evaluate((shapes) => {
    const { md } = window.__core;
    return shapes.map(({ name, text }) => {
      md.parseMarkdown(text); // the warm-up
      let best = Infinity;
      let tokens = 0;
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        const tree = md.parseMarkdown(text);
        best = Math.min(best, performance.now() - start);
        tokens = tree.length;
      }
      return { name, length: text.length, best, tokens };
    });
  }, PERF_SHAPES);
  expect(results.map((r) => r.length)).toEqual(PERF_SHAPES.map(() => 100000));
  const slow = results.filter((r) => r.best >= 200).map((r) => `${r.name}: ${r.best.toFixed(1)} ms`);
  expect(slow).toEqual([]);
  expect(results.every((r) => r.tokens > 0)).toBe(true); // a real parse, not an empty tree
});
