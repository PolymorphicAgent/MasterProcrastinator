// src/ui/download.js (v1.3.8, item 8; roadmap section 4.13, 4.12): the one place the new app turns a Blob into a download. It makes the object URL, the
// anchor and the revoke of every export here (the Data tab's, the notices', the backups', the preview copy's); `core-greps.test.js`'s data rule lets
// `createObjectURL`, `new Blob(` and `.href =` appear nowhere else of the Data surface. DOM only through the `doc` the caller passes, no storage, no
// network, no log.
//
//   saveFile(doc, blob, name)   a download of `blob` named `name` (`^[a-z0-9][a-z0-9-]*\.json$`): one object URL, an `<a download>` appended, clicked and
//                               removed in the same step, and `revokeObjectURL` exactly once, `REVOKE_AFTER_MS` later, scheduled from a `finally` so a
//                               throwing `click()` still revokes
//   saveText(doc, text, name)   `saveFile` over a Blob of `text` (type `application/json`)
//   saveReport(doc, text, name)   (v1.9.0) the feedback report: the same download over a Blob of `text` as `text/plain;charset=utf-8`, only for a name
//                               `^[a-z0-9][a-z0-9-]*\.txt$`; `saveFile` and `saveText` stay JSON only
//
// Decided (v1.3.8, item 8): classic revoked after 3 s and that worked in all three browsers; 10 s gives a slow disk room and holds the blob no longer. The
// Blob keeps its type: every download here is the app's own JSON or (v1.9.0) its own plain text, which a browser shows as text if it ignores `download`;
// B21's octet-stream rule is for stored files' bytes. A TypeError names the function and the field, never a value. The timer is the global `setTimeout`, looked up at call time.

export const REVOKE_AFTER_MS = 10000;
export const FILE_NAME_RE = /^[a-z0-9][a-z0-9-]*\.json$/;
const REPORT_NAME_RE = /^[a-z0-9][a-z0-9-]*\.txt$/;

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);

function checkDoc(doc, fn) {
  if (doc === null || typeof doc !== 'object' || doc.defaultView === null || typeof doc.defaultView !== 'object' || doc.defaultView === undefined) {
    throw fail(fn, 'doc must be a document');
  }
}

/** The document's own Blob (its realm), else the global one. */
const blobClassOf = (doc) => (typeof doc.defaultView.Blob === 'function' ? doc.defaultView.Blob : globalThis.Blob);

function checkName(name, fn) {
  if (typeof name !== 'string' || !FILE_NAME_RE.test(name)) throw fail(fn, 'name must be a lower-case file name ending in .json');
}

/** Save `blob` as `name`; see the header. Returns nothing. */
export function saveFile(doc, blob, name) {
  checkDoc(doc, 'saveFile');
  if (typeof blobClassOf(doc) !== 'function' || !(blob instanceof blobClassOf(doc))) throw fail('saveFile', 'blob must be a Blob');
  checkName(name, 'saveFile');
  download(doc, blob, name);
}

/** The one object URL, anchor and revoke; its callers have checked every argument. */
function download(doc, blob, name) {
  const win = doc.defaultView;
  const url = win.URL.createObjectURL(blob);
  try {
    const link = doc.createElement('a');
    link.download = name;
    link.href = url;
    link.hidden = true;
    doc.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
  } finally {
    setTimeout(() => win.URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  }
}

/** Save `text` as a JSON file named `name`. */
export function saveText(doc, text, name) {
  checkDoc(doc, 'saveText');
  if (typeof text !== 'string') throw fail('saveText', 'text must be a string');
  checkName(name, 'saveText');
  const Blob = blobClassOf(doc);
  saveFile(doc, new Blob([text], { type: 'application/json' }), name);
}

/** Save `text` as a plain text file named `name` (the feedback report). */
export function saveReport(doc, text, name) {
  checkDoc(doc, 'saveReport');
  if (typeof text !== 'string') throw fail('saveReport', 'text must be a string');
  if (typeof name !== 'string' || !REPORT_NAME_RE.test(name)) throw fail('saveReport', 'name must be a lower-case file name ending in .txt');
  const Blob = blobClassOf(doc);
  download(doc, new Blob([text], { type: 'text/plain;charset=utf-8' }), name);
}
