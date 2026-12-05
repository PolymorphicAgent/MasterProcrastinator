// Counts the calls classic makes to deleteFileById (js/utils.js), for the "no file was deleted" checks. Not a spec itself.
//
// deleteFileById is a function declaration at classic's top level, so reassigning window.deleteFileById changes what
// deleteTask calls. deleteTask decides synchronously which files to delete (the deletion itself is awaited, and its
// result is not), so right after the click a wrong deletion would already have called the function: no fixed wait is
// needed to see it.

/**
 * Wrap deleteFileById in the page (after classic has loaded). Returns an async function that gives the ids it has been
 * called with so far.
 */
export async function countFileDeletions(page) {
  await page.evaluate(() => {
    window.__fileDeletions = [];
    const original = window.deleteFileById;
    window.deleteFileById = function (id) {
      window.__fileDeletions.push(id);
      return original.apply(this, arguments);
    };
  });
  return () => page.evaluate(() => window.__fileDeletions.slice());
}
