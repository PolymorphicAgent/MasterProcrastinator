// The three passes of an e2e run and the title filter each gives a project (roadmap section 6). Pure functions (no I/O), so
// tests/unit/passes.test.js covers every case. Used by playwright.config.js.
//
//   normal  (MP_E2E_PASS absent or empty)  every test but the ones tagged @timing and @matrix.
//   timing  (MP_E2E_PASS=timing)           only the @timing tests (tests/run-e2e.mjs runs it second, on one worker).
//   matrix  (MP_E2E_PASS=matrix)           only the @matrix tests (tests/run-matrix.mjs, `npm run test:matrix`): the screenshot matrix makes
//                                          the PNGs of the look review in Finalize.
//
// A project's `tag` is the one that restricts it to tagged tests (@forcedark, @nowebgl, @smoke), or undefined for a project that runs
// every spec. The result is spread into the project's definition: a project-level grep replaces the config-level one, so every
// project states its own.

/** A pattern that no title matches: the grep of a project that has nothing to do in a pass. */
const NOTHING = /(?!)/;

/** The pass named by `env.MP_E2E_PASS`: 'normal' (absent or empty), 'timing' or 'matrix'; anything else throws. */
export function passOf(env = process.env) {
  const raw = env.MP_E2E_PASS;
  if (raw === undefined || raw === '') return 'normal';
  if (raw === 'timing' || raw === 'matrix') return raw;
  throw new Error(`MP_E2E_PASS must be empty, "timing" or "matrix", got ${JSON.stringify(raw)}`);
}

/** The `grep` and `grepInvert` of a project with `tag` (or none) in `pass`. */
export function selectFor(pass, tag) {
  if (pass === 'timing') return { grep: new RegExp(`^(?=.*@timing)${tag ? `(?=.*${tag})` : ''}`), grepInvert: /@matrix/ };
  if (pass === 'matrix') return { grep: tag ? NOTHING : /@matrix/ };
  if (pass === 'normal') return { ...(tag ? { grep: new RegExp(tag) } : {}), grepInvert: /@timing|@matrix/ };
  throw new Error(`unknown pass ${JSON.stringify(pass)}`);
}
