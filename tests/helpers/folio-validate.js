// The report check of Folio's feedback service, for the tests: `validate()` and its limits are server/lib/report.mjs' (v1.9.1), and
// VECTORS are the rows of report-vectors.json, a file that is the same in this repository and in Folio's (tests/server/ there). No
// test reads Folio's folder.
//
// A row is { name, input, expected }, where `expected` is validate's whole answer: the good report, both drops, each error, the idea
// without steps, and `app` in a body (which validate drops). The route runs the same rows (tests/server/feedback-proxy.test.js).

import { readFileSync } from 'node:fs';

export { CONFIG, LIMITS, validate } from '../../server/lib/report.mjs';

export const VECTORS = Object.freeze(JSON.parse(readFileSync(new URL('./report-vectors.json', import.meta.url), 'utf8')).map((row) => Object.freeze(row)));
