// The report check of Folio's feedback service: `validate()` and its limits, ported from Folio's server/feedback.js at a75e784 (the service v1.9.1 sends to),
// so that what `src/net/feedback.js` builds can be judged by the rules that will receive it. No test reads Folio's folder. The one change from Folio's code:
// the second argument defaults to Folio's own minimum of 3 seconds.
//
// VECTORS are the rows of Folio's tests/server/test.js for `validate()` (the good report, both drops, each error, the idea without steps), as
// { name, input, expected }, where `expected` is validate's whole answer: v1.9.1's route runs the same rows.

export const LIMITS = Object.freeze({ text: 5000, steps: 3000, email: 200, field: 200, errors: 5, msg: 500, frames: 6, frame: 300 });
export const CONFIG = Object.freeze({ minSeconds: 3 });

const str = (v, n) => typeof v === 'string' && v.length <= n;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** A report from Folio's form, checked and cut down to the fields it sends; drop: a bot's, answered as if kept. */
export function validate(b, c = CONFIG) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'not-a-report' };
  if (typeof b.website === 'string' && b.website.trim()) return { drop: 'honeypot' };
  if (!(Number(b.elapsed) >= c.minSeconds)) return { drop: 'too-fast' };
  const kind = b.kind === 'idea' || b.kind === 'problem' ? b.kind : null;
  if (!kind) return { error: 'kind' };
  const text = typeof b.text === 'string' ? b.text.trim() : '';
  if (!text) return { error: 'text' };
  if (text.length > LIMITS.text) return { error: 'text-too-long' };
  const steps = kind === 'problem' && typeof b.steps === 'string' ? b.steps.trim() : '';
  if (steps.length > LIMITS.steps) return { error: 'steps-too-long' };
  const email = typeof b.email === 'string' ? b.email.trim() : '';
  if (email && (email.length > LIMITS.email || !EMAIL.test(email))) return { error: 'email' };
  let details = null;
  if (b.details != null) {
    const d = b.details;
    if (typeof d !== 'object' || Array.isArray(d)) return { error: 'details' };
    details = {};
    for (const k of ['build', 'browser', 'system', 'window', 'language', 'secure', 'where', 'touch']) {
      if (d[k] == null) continue;
      if (!str(d[k], LIMITS.field)) return { error: 'details' };
      details[k] = d[k];
    }
    const E = d.errors == null ? [] : d.errors;
    if (!Array.isArray(E) || E.length > LIMITS.errors) return { error: 'details' };
    details.errors = [];
    for (const e of E) {
      const fr = e?.frames == null ? [] : e.frames;
      if (!e || typeof e !== 'object' || !str(e.msg, LIMITS.msg) || (e.at != null && !str(e.at, 20)) || !Array.isArray(fr) || fr.length > LIMITS.frames
        || !fr.every((x) => str(x, LIMITS.frame))) return { error: 'details' };
      details.errors.push({ at: e.at || '', kind: e.kind === 'shown' ? 'shown' : 'uncaught', msg: e.msg, frames: fr, n: Math.max(1, Math.min(1e6, Math.floor(Number(e.n) || 1))) });
    }
  }
  return { report: { kind, text, steps, email, details } };
}

const good = {
  v: 1, kind: 'problem', text: ' It broke. ', steps: 'Click.', email: 'a@b.test', website: '', elapsed: 5,
  details: { build: 'stage 8 part 3b', browser: 'Chrome 141', extra: 'gone', errors: [{ at: '09:00:00', kind: 'uncaught', msg: 'E', frames: ['at f (a.html:1:2)'], n: 2 }] },
};
const goodReport = {
  kind: 'problem', text: 'It broke.', steps: 'Click.', email: 'a@b.test',
  details: { build: 'stage 8 part 3b', browser: 'Chrome 141', errors: [{ at: '09:00:00', kind: 'uncaught', msg: 'E', frames: ['at f (a.html:1:2)'], n: 2 }] },
};
const row = (name, input, expected) => Object.freeze({ name, input, expected });

export const VECTORS = Object.freeze([
  row('a report is checked and kept to the fields Folio sends', good, { report: goodReport }),
  row('the hidden field filled in is dropped', { ...good, website: 'http://spam' }, { drop: 'honeypot' }),
  row('sent too soon after the form opened is dropped', { ...good, elapsed: 1 }, { drop: 'too-fast' }),
  row('sent with no time is dropped', { ...good, elapsed: undefined }, { drop: 'too-fast' }),
  row('an unknown kind', { ...good, kind: 'rant' }, { error: 'kind' }),
  row('a blank text', { ...good, text: '  ' }, { error: 'text' }),
  row('a text over its limit', { ...good, text: 'x'.repeat(5001) }, { error: 'text-too-long' }),
  row('steps over their limit', { ...good, steps: 'x'.repeat(3001) }, { error: 'steps-too-long' }),
  row('a bad email address', { ...good, email: 'nope' }, { error: 'email' }),
  row('errors that are no list', { ...good, details: { errors: 'x' } }, { error: 'details' }),
  row('a browser over its limit', { ...good, details: { browser: 'x'.repeat(201) } }, { error: 'details' }),
  row('null is no report', null, { error: 'not-a-report' }),
  row('a list is no report', [1], { error: 'not-a-report' }),
  row('an idea keeps no steps', { ...good, kind: 'idea' }, { report: { ...goodReport, kind: 'idea', steps: '' } }),
  row('no details is fine', { ...good, details: null }, { report: { ...goodReport, details: null } }),
]);
