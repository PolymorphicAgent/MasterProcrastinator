// The port of Folio's `validate()` (tests/helpers/folio-validate.js) against its own rows, so that the builder's test judges by rules that work.
//
// Mutations this file must fail on (v1.9.0; shown once in a scratch copy, never committed): the honeypot not looked at, the seconds not asked, an idea
// keeping its steps, the extra fields of the details kept, a length limit off by one, the text not trimmed.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LIMITS, VECTORS, validate } from '../helpers/folio-validate.js';

describe("Folio's validate(), as ported", () => {
  for (const { name, input, expected } of VECTORS) {
    test(name, () => {
      assert.deepEqual(validate(input), expected);
    });
  }

  test('the rows hold the good report, both drops, each error and the idea without steps', () => {
    const answers = VECTORS.map((v) => Object.keys(v.expected)[0] === 'report' ? 'report' : Object.values(v.expected)[0]);
    for (const wanted of ['report', 'honeypot', 'too-fast', 'not-a-report', 'kind', 'text', 'text-too-long', 'steps-too-long', 'email', 'details']) {
      assert.ok(answers.includes(wanted), wanted);
    }
  });

  test('every limit holds at its value and refuses one over', () => {
    const base = { kind: 'problem', text: 't', steps: '', email: '', elapsed: 3 };
    const entry = { at: '', kind: 'uncaught', msg: 'm', frames: [], n: 1 };
    const withError = (patch) => ({ ...base, details: { errors: [{ ...entry, ...patch }] } });
    const cases = [
      [(n) => ({ ...base, text: 'x'.repeat(n) }), LIMITS.text, 'text-too-long'],
      [(n) => ({ ...base, steps: 'x'.repeat(n) }), LIMITS.steps, 'steps-too-long'],
      [(n) => ({ ...base, email: `${'x'.repeat(n - 7)}@b.test` }), LIMITS.email, 'email'],
      [(n) => ({ ...base, details: { system: 'x'.repeat(n) } }), LIMITS.field, 'details'],
      [(n) => ({ ...base, details: { errors: new Array(n).fill(entry) } }), LIMITS.errors, 'details'],
      [(n) => withError({ msg: 'x'.repeat(n) }), LIMITS.msg, 'details'],
      [(n) => withError({ at: 'x'.repeat(n) }), 20, 'details'],
      [(n) => withError({ frames: new Array(n).fill('f') }), LIMITS.frames, 'details'],
      [(n) => withError({ frames: ['x'.repeat(n)] }), LIMITS.frame, 'details'],
    ];
    for (const [make, max, error] of cases) {
      assert.ok(validate(make(max)).report, `${error} at ${max}`);
      assert.deepEqual(validate(make(max + 1)), { error }, `${error} at ${max + 1}`);
    }
    assert.equal(validate(withError({ n: 2e6 })).report.details.errors[0].n, 1e6);
    assert.equal(validate(withError({ n: 0 })).report.details.errors[0].n, 1);
    assert.deepEqual(validate({ ...base, elapsed: 2.9 }), { drop: 'too-fast' });
    assert.deepEqual(validate({ ...base, elapsed: 4 }, { minSeconds: 5 }), { drop: 'too-fast' });
  });
});
