// The report check of Folio's feedback service: `validate()` and its limits, ported from Folio's server/feedback.js at a75e784
// (v1.9.0, moved here from tests/helpers/folio-validate.js in v1.9.1). The feedback route (feedback-proxy.mjs) runs it before
// it forwards a report, and Folio runs its own `validate()` again. Both are held to the same rows, report-vectors.json, a file
// that is the same in both repositories: a change to either `validate()` goes into both.
//
// The one change from Folio's code: the second argument defaults to Folio's own minimum of 3 seconds. No side effects when
// imported.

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
