// The 200 ms budget (roadmap section 7, v1.2.0, item 10): a pathological input of 100 KB parses in under 200 ms. Each shape of
// PERF_SHAPES (tests/helpers/md-check.js) is 100,000 UTF-16 code units; one warm-up call, then three timed calls, and the fastest must
// be under 200 ms (the fastest of three, so a busy machine's pause does not fail a linear parser, while a quadratic one takes
// seconds). The output of the last call is checked: its rebuild equals the input with its line breaks made line feeds, so the
// timing is of a real parse.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PERF_SHAPES, checkTree, rebuild } from '../helpers/md-check.js';
import { parseMarkdown } from '../../src/core/markdown.js';

const BUDGET_MS = 200;

describe('the shapes', () => {
  test('there are the shapes of the brief, each 100,000 code units', () => {
    const names = PERF_SHAPES.map((s) => s.name);
    assert.equal(new Set(names).size, names.length, 'the names are distinct');
    assert.equal(PERF_SHAPES.length, 36, "the shapes of the brief");
    for (const { name, text } of PERF_SHAPES) assert.equal(text.length, 100000, name);
    for (const want of ['*', '**a', '*a', '`', '`a', '[', '[a](', '](', '[a]', '[]', 'https://', 'http://a.b ', '(https://x.y/z) ', '*`', '**`', '[**', '[`', '*a **b']) assert.ok(names.includes(want), want);
    assert.ok(names.some((n) => n.startsWith('[a]')) && names.some((n) => n.startsWith('[]') && n.length === 3));
  });
});

describe('every pathological shape parses in under 200 ms', () => {
  for (const { name, text } of PERF_SHAPES) {
    test(JSON.stringify(name), () => {
      parseMarkdown(text); // the warm-up
      let best = Infinity;
      let tree;
      for (let i = 0; i < 3; i++) {
        const start = performance.now();
        tree = parseMarkdown(text);
        best = Math.min(best, performance.now() - start);
      }
      assert.equal(rebuild(tree), text.replace(/\r\n|\r/g, '\n'), 'the output rebuilds the input');
      assert.ok(best < BUDGET_MS, `${name}: ${best.toFixed(1)} ms`);
    });
  }

  test('the output of a few shapes is a well-formed tree', () => {
    for (const { name, text } of PERF_SHAPES.filter((s) => ['**a', '- a\n', 'http://a.b ', '\n', 'drawn from the delimiters'].includes(s.name))) {
      checkTree(parseMarkdown(text));
      assert.ok(name);
    }
  });
});
