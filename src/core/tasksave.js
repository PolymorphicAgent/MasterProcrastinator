// src/core/tasksave.js (v1.3.7, item 5; roadmap §4.2, §4.4, §4.8, §4.11): `saveTask(store, request)`, the one sequence of a task dialog's save (New,
// Edit and Save as new), with no DOM.
//
// The sequence: the request is checked whole and synchronously, before any file id is chosen (a caller's mistake puts nothing); then the store's
// state (a store that would refuse puts nothing); then the staged files are put, outside the lock, each under an id chosen before the first put
// (`putPlan`); then ONE store call, `updateItem` or `addItem`, carrying the changed fields and the attachment changes (applied by the store to the
// fresh item, by id); the attempt's files are kept only when that call wrote a list that references them, and cleaned up at once otherwise (§4.8:
// a record outlives its attempt only when a written list references it). The whole promise is counted with `store.track(promise, 'save')`.
// An icon named by id (v1.4.4: a saved tile or the default icon, a file already stored) is not put: the store call carries `needFiles`, and
// that id is never among the attempt's ids, so no clean-up can delete a file the attempt did not make.
//
// What it resolves: the store's result (or `refused` / `files`, `failed` / `files`, `missing`) plus `fileIds`, the ids it put (or tried to).
// A caller's mistake rejects with a TypeError that names `saveTask` and the field, never a value; a storage failure is a result. A store call
// that rejects after the puts is a store bug: it rejects here and deletes nothing more than `putPlan`'s own clean-ups.
//
// It must never: touch a browser storage API or the tasks lock (only the store and its file store do), open a file store of its own,
// write `hw.tasks` or the deferred-delete queue (the store does), read a file's bytes, make a URL, touch the DOM, log, alert, confirm or prompt,
// or put a stored value into an error message.

import { isFileId, newFileId } from './ids.js';
import { cleanUp, putPlan } from './inline.js';
import { LEGACY_INLINE, holdsInlineData, isObj, parseJSON, patchItem } from './schema.js';

const fail = (what) => new TypeError(`saveTask: ${what}`);

const REQUEST_NAMES = Object.freeze(['mode', 'target', 'from', 'fields', 'remove', 'removeIds', 'files', 'place']);
const FILES_NAMES = Object.freeze(['icon', 'attachments']);
/** What `fields` may not name: the stamps and id are the store's, the icon and the attachments come from `files` and `removeIds`. */
const FORBIDDEN_FIELDS = Object.freeze(['id', 'createdAt', 'updatedAt', 'completedAt', 'iconId', 'attachments']);
const DEFAULT_TYPE = 'application/octet-stream';

const isBlob = (v) => typeof Blob === 'function' && v instanceof Blob;
const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
/** A file already stored, named as exactly `{ id }` (a file id). */
const isStoredIcon = (v) => !isBlob(v) && isObj(v) && Object.keys(v).length === 1 && Object.hasOwn(v, 'id') && isFileId(v.id);

/** The request, checked whole and copied: `{ mode, target, from, fields, remove, removeIds, icon, attachments, place }`. A TypeError otherwise. */
function checkRequest(request) {
  if (!isObj(request)) throw fail('request must be an object');
  for (const name of Object.keys(request)) {
    if (!REQUEST_NAMES.includes(name)) throw fail('request names a field that is not one of the known ones');
  }
  const { mode } = request;
  if (mode !== 'edit' && mode !== 'new') throw fail("request.mode must be 'edit' or 'new'");
  const edit = mode === 'edit';

  const { target, from = null, place } = request;
  if (edit) {
    const byId = typeof target === 'string' && target !== '';
    const keys = isObj(target) ? Object.keys(target) : [];
    const hasJSON = isObj(target) && typeof target.json === 'string' && target.json !== '';
    const byJSON = hasJSON && keys.length === 1;
    const byIdAndJSON = hasJSON && keys.length === 2 && typeof target.id === 'string' && target.id !== '';
    if (!byId && !byJSON && !byIdAndJSON) throw fail('request.target must be an id, { json } or { id, json }');
    if (from !== null) throw fail('request.from is for mode new');
    if (place !== undefined) throw fail('request.place is for mode new');
  } else {
    if (target !== undefined) throw fail('request.target is for mode edit');
    if (place !== undefined && !isObj(place)) throw fail('request.place must be an object');
    for (const side of ['before', 'after']) {
      if (isObj(place) && place[side] !== undefined && !Array.isArray(place[side])) throw fail(`request.place.${side} must be an array`);
    }
    if (isObj(place) && Object.hasOwn(place, 'top')) {
      if (typeof place.top !== 'boolean') throw fail('request.place.top must be a boolean');
      if (place.top && (place.before !== undefined || place.after !== undefined)) throw fail('request.place.top stands alone');
    }
  }
  if (from !== null) {
    if (typeof from !== 'string') throw fail('request.from must be a string or null');
    let parsed;
    try {
      parsed = parseJSON(from);
    } catch {
      throw fail('request.from must be the JSON of one item');
    }
    if (!isObj(parsed)) throw fail('request.from must be the JSON of one item');
    if (holdsInlineData(parsed)) throw fail('request.from must not hold inline data');
  }

  const { fields = {}, remove = [], removeIds = [], files = {} } = request;
  if (!isObj(fields)) throw fail('request.fields must be an object');
  for (const name of FORBIDDEN_FIELDS) {
    if (Object.hasOwn(fields, name)) throw fail(`request.fields must not name ${name}`);
  }
  if (!isStringArray(remove)) throw fail('request.remove must be an array of strings');
  if (!isStringArray(removeIds)) throw fail('request.removeIds must be an array of strings');
  if (!edit && remove.length > 0) throw fail('request.remove is for mode edit');
  // the values and names `fields` and `remove` hold, by the rules the store's patch applies (a dry run on an empty item names the field)
  try {
    patchItem({}, fields, { remove });
  } catch (err) {
    throw fail(err instanceof TypeError ? err.message.replace(/^[A-Za-z]+: /, '') : 'request.fields or request.remove is not valid');
  }

  if (!isObj(files)) throw fail('request.files must be an object');
  for (const name of Object.keys(files)) {
    if (!FILES_NAMES.includes(name)) throw fail('request.files names a field that is not icon or attachments');
  }
  const { icon = null, attachments = [] } = files;
  if (icon !== null && icon !== 'remove' && !isBlob(icon) && !isStoredIcon(icon)) throw fail("request.files.icon must be a Blob, { id }, 'remove' or null");
  if (!Array.isArray(attachments) || !attachments.every(isBlob)) throw fail('request.files.attachments must be an array of Blobs');

  const kept = isStoredIcon(icon) ? { id: icon.id } : icon;
  return { mode, target, from, fields: { ...fields }, remove: [...remove], removeIds: [...removeIds], icon: kept, attachments: [...attachments], place: place ?? {} };
}

/** The store's own refusal for a state that would refuse a write, else `null` (the gate of store.js, read from `store.state()`). */
function refusalOf(state) {
  if (state.phase === 'closed') return { status: 'refused', reason: 'closed', ctx: {} };
  if (state.phase === 'new' || state.phase === 'loading') return { status: 'refused', reason: 'not-loaded', ctx: {} };
  if (state.phase === 'read-only') return { status: 'refused', reason: 'read-only', why: state.readOnly, ctx: {} };
  if (state.pendingForeign !== null) return { status: 'refused', reason: 'foreign-pending', ctx: {} };
  return null;
}

const reference = (id, blob) => ({ id, name: typeof blob.name === 'string' ? blob.name : '', type: blob.type || DEFAULT_TYPE });

async function attempt(store, req) {
  const refused = refusalOf(store.state());
  if (refused !== null) return { ...refused, fileIds: [] };

  // the files: the icon first, then the attachments in order, every id chosen before the first put
  const blobs = [];
  if (isBlob(req.icon)) blobs.push(req.icon);
  blobs.push(...req.attachments);
  let fileStore = null;
  let ids = [];
  if (blobs.length > 0) {
    fileStore = store.fileStore();
    const state = store.state();
    if (fileStore === null || state.files !== 'available') return { status: 'refused', reason: 'files', cause: state.filesCause, ctx: {}, fileIds: [] };
    ids = blobs.map(() => newFileId());
    const plan = blobs.map((blob) => ({ blob, name: typeof blob.name === 'string' ? blob.name : '', type: blob.type || DEFAULT_TYPE }));
    const put = await putPlan(fileStore, plan, ids);
    if (!put.ok) return { status: 'failed', cause: put.cause, error: put.error, stage: 'files', ctx: {}, fileIds: ids };
  }
  const storedId = isStoredIcon(req.icon) ? req.icon.id : null; // not put here, so it never enters `ids`
  const iconId = isBlob(req.icon) ? ids[0] : storedId;
  const added = req.attachments.map((blob, i) => reference(ids[(isBlob(req.icon) ? 1 : 0) + i], blob));
  const attachmentChanges = { add: added, remove: req.removeIds };

  const patch = { ...req.fields };
  const remove = [...req.remove];
  if (iconId !== null) patch.iconId = iconId;
  else if (req.icon === 'remove') {
    patch.iconId = null;
    for (const name of LEGACY_INLINE) if (!remove.includes(name)) remove.push(name); // patchItem's guard 2: a hidden leftover would come back
  }

  const { target } = req;
  const need = storedId === null ? {} : { needFiles: [storedId] };
  let pending;
  if (req.mode === 'new') {
    pending = store.addItem(patch, req.place, { from: req.from === null ? undefined : req.from, attachmentChanges, ...need });
  } else if (typeof target === 'string') {
    pending = store.updateItem(target, patch, { remove, attachmentChanges, ...need });
  } else if (typeof target.id === 'string') {
    // An id that more than one item holds names the first of them, and another tab's delete or move of that first one would make the id name its twin.
    // The item the dialog opened is checked by its JSON, in the same synchronous step as the store call: it must still be the first item with that id.
    let first = null;
    for (const v of store.tasks().views) {
      if (v.id === target.id) {
        first = v.index;
        break;
      }
    }
    if (first === null || store.itemJSON(first) !== target.json) {
      if (ids.length > 0) cleanUp(fileStore, ids);
      return { status: 'missing', fileIds: ids };
    }
    pending = store.updateItem(target.id, patch, { remove, attachmentChanges, ...need });
  } else {
    // An item with no id is found by its JSON, after the puts, in the same synchronous step as the store call: the store resolves an index at the
    // call, so one found before an await could name another item once another tab deleted or moved one.
    // The scan walks the views' own list indexes: a non-object entry stays in the list but has no view, so `views.length` is shorter than the list.
    let at = -1;
    for (const v of store.tasks().views) {
      if (store.itemJSON(v.index) === target.json) {
        at = v.index;
        break;
      }
    }
    if (at < 0) {
      if (ids.length > 0) cleanUp(fileStore, ids);
      return { status: 'missing', fileIds: ids };
    }
    pending = store.updateItem({ index: at }, patch, { remove, attachmentChanges, ...need });
  }
  const result = await pending; // a rejection (a store bug: the mistakes were caught first) deletes nothing and rejects
  if (result.status !== 'written' && ids.length > 0) cleanUp(fileStore, ids); // nothing references them: a v2 write that fails wrote nothing
  return { ...result, fileIds: ids };
}

/**
 * Saves one dialog's task through `store`. `request`: `{ mode: 'edit' | 'new', target, from, fields, remove, removeIds, files, place }`.
 *   - `mode: 'edit'`: `target` is the item's id, `{ json }` (the item's JSON as the dialog read it) for an item with no id, or `{ id, json }` for an
 *     id that more than one item holds (it must still be the first item with that id and still print as `json`, else `missing`); `remove` the names of
 *     removable fields; `fields` the fields to change.
 *   - `mode: 'new'`: `from` a JSON string of one stored item (Save as new) or `null`; `fields` the new item's fields (over the source's); `place`
 *     where it goes (`addItem`'s place: `{ before, after }`, or `{ top: true }` for index 0 of the fresh list).
 *   - `removeIds`: the ids of stored attachments to remove; `files`: `{ icon: Blob | { id } | 'remove' | null, attachments: [Blob] }` (a `File`
 *     is a Blob with a `name`; `{ id }` is a file already stored, v1.4.4).
 * Resolves the store's result plus `fileIds` (see the header). A malformed request rejects with a TypeError.
 */
export async function saveTask(store, request) {
  if (!isObj(store) || ['state', 'fileStore', 'updateItem', 'addItem', 'itemJSON', 'tasks', 'track'].some((n) => typeof store[n] !== 'function')) {
    throw fail('store must be a store');
  }
  const req = checkRequest(request);
  return store.track(attempt(store, req), 'save');
}
