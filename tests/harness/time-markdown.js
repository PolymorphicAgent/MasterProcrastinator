// The module script of tests/harness/time-markdown.html (v1.2.0). It imports the two core modules by relative paths (the dev server
// serves src/ and tests/harness/ in --dev only), exposes their namespaces as window.__core = { time, md }, and sets #status to "ready".
// A failed import is a module error in the console, which the spec's guard turns into a failure; the status then stays "loading".

import * as time from '../../src/core/time.js';
import * as md from '../../src/core/markdown.js';

window.__core = { time, md };
document.getElementById('status').textContent = 'ready';
