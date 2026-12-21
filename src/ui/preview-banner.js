// The preview banner (roadmap section 4.10; v1.3.1): the markup is index.html's (static, shown before this module runs); this module wires
// it. DOM only: every text goes through `textContent`, no HTML is ever built, and it reaches no storage and no network.
//
//   const banner = wirePreviewBanner(document, { onReset });
//   banner.showReset()        un-hide "Reset from real data" (preview mode has its copy)
//   banner.showStatus(text)   the status line (role="status"); '' clears it
//   banner.showReload()       un-hide the Reload button (it reloads the page)
//   banner.setBusy(boolean)   disable or enable the banner's buttons (Reset is running)
//   banner.showSecondTab() / showUnsupported() / showFailed()   the three words for a page that doesn't run
//   banner.hide()             hide the whole banner (real mode)
//
// Reset asks once, in the banner (an inline step, not a dialog): the Reset button hides itself and shows the confirm block with the focus on
// Cancel; Cancel and Esc (a keydown on the confirm block) put the focus back on the Reset button; "Reset" calls `onReset()` once and keeps both
// confirm buttons disabled until it settles.

export const SECOND_TAB_TEXT = 'The preview is already open in another tab. Use that tab, or close it and reload this one.';
export const UNSUPPORTED_TEXT = "This browser can't run the preview.";
export const FAILED_TEXT = "The preview couldn't start.";

/** `doc` is the page's document; `onReset` returns a promise (or a value) that settles when the reset has ended. */
export function wirePreviewBanner(doc, { onReset } = {}) {
  if (typeof onReset !== 'function') throw new TypeError('wirePreviewBanner: onReset must be a function');
  const el = (id) => {
    const found = doc.getElementById(id);
    if (found === null) throw new TypeError(`wirePreviewBanner: the page has no #${id}`);
    return found;
  };
  const banner = el('preview-banner');
  const resetButton = el('preview-reset');
  const confirmBlock = el('preview-confirm');
  const confirmYes = el('preview-confirm-yes');
  const confirmNo = el('preview-confirm-no');
  const status = el('preview-status');
  const reloadButton = el('preview-reload');

  let busy = false;
  let asking = false;

  const syncDisabled = () => {
    resetButton.disabled = busy;
    confirmYes.disabled = busy;
    confirmNo.disabled = busy;
    reloadButton.disabled = false;
  };

  function openConfirm() {
    asking = true;
    resetButton.hidden = true;
    confirmBlock.hidden = false;
    confirmNo.focus();
  }

  function closeConfirm({ focusReset }) {
    asking = false;
    confirmBlock.hidden = true;
    resetButton.hidden = false;
    if (focusReset) resetButton.focus();
  }

  resetButton.addEventListener('click', () => {
    if (!busy) openConfirm();
  });
  confirmNo.addEventListener('click', () => {
    if (!busy) closeConfirm({ focusReset: true });
  });
  confirmBlock.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && asking && !busy) {
      e.preventDefault();
      closeConfirm({ focusReset: true });
    }
  });
  let asked = false;
  confirmYes.addEventListener('click', () => {
    if (busy || asked) return;
    asked = true;
    busy = true;
    syncDisabled();
    let outcome;
    try {
      outcome = Promise.resolve(onReset());
    } catch (err) {
      outcome = Promise.reject(err);
    }
    outcome.then(
      (res) => {
        // A reset that ends in a reload keeps its buttons off; one that failed leaves the Reload button to the caller.
        confirmBlock.hidden = true;
        asking = false;
        if (res === null || typeof res !== 'object' || res.status !== 'reloading') {
          asked = false;
          busy = false;
          syncDisabled();
        }
      },
      (err) => {
        confirmBlock.hidden = true;
        asking = false;
        asked = false;
        busy = false;
        syncDisabled();
        setTimeout(() => {
          throw err;
        }, 0);
      },
    );
  });
  reloadButton.addEventListener('click', () => {
    doc.defaultView.location.reload();
  });

  return Object.freeze({
    showReset() {
      if (!asking) resetButton.hidden = false;
    },
    showStatus(text) {
      status.textContent = String(text);
    },
    showReload() {
      reloadButton.hidden = false;
    },
    setBusy(value) {
      busy = Boolean(value);
      syncDisabled();
    },
    showSecondTab() {
      resetButton.hidden = true;
      status.textContent = SECOND_TAB_TEXT;
    },
    showUnsupported() {
      resetButton.hidden = true;
      status.textContent = UNSUPPORTED_TEXT;
    },
    showFailed() {
      resetButton.hidden = true;
      confirmBlock.hidden = true;
      status.textContent = FAILED_TEXT;
    },
    hide() {
      banner.hidden = true;
    },
  });
}
