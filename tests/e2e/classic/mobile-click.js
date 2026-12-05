// The one place that works around B26 for the mobile project. Not a spec itself.
//
// B26: at 390 px classic is about 880 px wide (the header's title block keeps its full width and the buttons sit to its
// right, off-screen), and the header intercepts real taps ("<header class="app-header"> intercepts pointer events"); the
// dialogs' close buttons are refused the same way. So on the mobile project the click event is dispatched on the element
// (the same handler runs); in every other project a real click is made.
//
// v1.1.4 fixes B26 and deletes this file: tap() and press() become plain `locator.click()` / `locator.tap()` calls, and
// bugs-b26.spec.js (a test.fail() until then) is the proof that real taps reach the buttons.

import { test } from '@playwright/test';

/** Click (a click event on the mobile project, a real click elsewhere). `locator` is a Playwright Locator. */
export function tap(locator) {
  return test.info().project.name === 'mobile' ? locator.dispatchEvent('click') : locator.click();
}

/** Same as tap(), for a selector or a Locator: press(page, '#settingsBtn'). */
export function press(page, target) {
  return tap(typeof target === 'string' ? page.locator(target) : target);
}
