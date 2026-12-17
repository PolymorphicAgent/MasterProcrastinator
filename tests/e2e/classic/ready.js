// Readiness of classic's page, shared by the classic specs (v1.1.2). Not a spec itself.
// Since v1.1.2 a render no longer means the app has loaded: the first render comes as soon as hw.tasks is read, and the
// commit refuses every mutation until `state.loaded` is true (the seal check on load and the inline move have finished).
// So "ready" is the first render AND state.loaded. Specs that goto or reload by hand wait with waitForLoaded (or use
// gotoClassic). B23's tests, which are about the time before the load has finished, do not use it for that step.

import { CLASSIC_URL } from '../../helpers/urls.js';

/** Wait until classic's first render has run (render() always sets the progress bar's width) and its load has finished. */
export async function waitForLoaded(page) {
  await page.waitForFunction(() => document.getElementById('progressBar')?.style.width !== '' && state.loaded === true);
}

/**
 * page.goto(base), then wait until the app is loaded; `base` is CLASSIC_URL, or the base a characterized test receives from
 * characterize() (v1.3.0). (A test that needs a query or a hash goes there itself, then waitForLoaded.)
 */
export async function gotoClassic(page, base = CLASSIC_URL) {
  await page.goto(base);
  await waitForLoaded(page);
}
