// src/core/tiles.js (v1.4.4, items 1 to 3; roadmap §4.4, §4.5, §4.8): the saved tiles (`mp.tiles`) and the default color and icon
// (`mp.settings`' `defaultColor` and `defaultIconId`), the one writer of them for the UI, over a store passed in. No DOM.
//
// What it holds: `saveColorTile`, `removeColorTile`, `restoreColorTile`, `setDefaultColor` (one `mutateKey` each) and `saveIconTile`,
// `removeIconTile`, `restoreIconTile`, `setDefaultIcon` (one `store.run` each, with `needsFiles`: with file storage down no icon tile and no
// default icon changes, since the protected set could not be recomputed and no Undo could work).
//
// An icon tile and the default icon hold a file record (§4.8). A new reference to one is written this way, all in one lock hold: the target
// key is read first (a key that can't be written ends here, with nothing protected), then `holdFiles` (protect, then look), then the write;
// a write that did not land recomputes the protected set before the hold ends, so no id is left that only `mp.protectedFiles` holds. A
// removal never deletes: the store queues the freed id for 24 h. A file this module put itself is cleaned up unless its tile was written.
//
// What it resolves: the store's result (`written`, `noop`, `refused`, `failed`), plus `noop` with `why` ('present', 'absent'), `refused` /
// `unknown-entries` (a field with an entry this version doesn't know) and `refused` / `file-gone` (with `ids`). A caller's mistake is a
// TypeError that names the function, never a value; a storage failure is a result.
//
// It must never: touch a browser storage API (it reads through the adapter the store's transaction hands it), write a key itself (only the
// store does), log, touch the DOM, or delete a file record it did not put.

import { isHeld } from './adapters.js';
import { isFileId, newFileId } from './ids.js';
import { cleanUp, putPlan } from './inline.js';
import { holdFiles, recomputeProtected } from './refs.js';
import { ITEM_FIELDS, KEYS, defaultColorPatch, defaultIconPatch, hex6, isObj, readVerdict, tilePatch, tilesView } from './schema.js';

const DEFAULT_TYPE = 'application/octet-stream';

const fail = (fnName, what) => new TypeError(`${fnName}: ${what}`);
const isColor = ITEM_FIELDS.color.valid;
const isBlob = (v) => typeof Blob === 'function' && v instanceof Blob;
const isIndex = (v) => Number.isSafeInteger(v) && v >= 0;

const refused = (reason, extra = {}) => ({ status: 'refused', reason, ...extra, ctx: {} });
const noop = (why) => ({ status: 'noop', why, ctx: {} });
const stopped = (why) => (why === 'unknown' ? refused('unknown-entries') : noop(why));

function checkStore(fnName, store, names) {
  if (!isObj(store) || names.some((n) => typeof store[n] !== 'function')) throw fail(fnName, 'store must be a store');
}

/**
 * One tile change through `write` (`store.mutateKey` or `tx.patchKey` over `mp.tiles`): `{ result, index }`, where `result` is the write's,
 * or what `tilePatch`'s answer on the fresh value stands for when there was nothing to write.
 */
async function applyTile(write, name, op) {
  let patch = null;
  const result = await write((raw) => {
    patch = tilePatch(raw, name, op);
    return patch.next;
  });
  return { result: patch !== null && patch.next === null ? stopped(patch.why) : result, index: patch === null ? -1 : patch.index };
}

const tilesWriter = (store, name) => (apply) => store.mutateKey(KEYS.tiles, apply, { name });
const tilesInHold = (tx) => (apply) => tx.patchKey(KEYS.tiles, apply);

// ---------------------------------------------------------------------------------------------------------------------
// Colors (no file, so they work with file storage down)
// ---------------------------------------------------------------------------------------------------------------------

/** Adds `color` (saved as `hex6`) to the saved colors. */
export async function saveColorTile(store, color) {
  checkStore('saveColorTile', store, ['mutateKey']);
  if (!isColor(color)) throw fail('saveColorTile', 'color must be a hex color');
  return (await applyTile(tilesWriter(store, 'saveColorTile'), 'colors', { add: color })).result;
}

/** Removes `color` from the saved colors. A written result carries `removed: { value, index }` for the Undo. */
export async function removeColorTile(store, color) {
  checkStore('removeColorTile', store, ['mutateKey']);
  if (!isColor(color)) throw fail('removeColorTile', 'color must be a hex color');
  const { result, index } = await applyTile(tilesWriter(store, 'removeColorTile'), 'colors', { remove: color });
  return result.status === 'written' ? { ...result, removed: { value: hex6(color), index } } : result;
}

/** Puts a removed color back at its old place. */
export async function restoreColorTile(store, removed) {
  checkStore('restoreColorTile', store, ['mutateKey']);
  if (!isObj(removed) || !isColor(removed.value) || !isIndex(removed.index)) throw fail('restoreColorTile', 'removed must be what removeColorTile gave');
  return (await applyTile(tilesWriter(store, 'restoreColorTile'), 'colors', { add: removed.value, index: removed.index })).result;
}

/** Sets the default task color, or clears it (`null`). */
export async function setDefaultColor(store, color) {
  checkStore('setDefaultColor', store, ['mutateKey']);
  if (color !== null && !isColor(color)) throw fail('setDefaultColor', 'color must be a hex color or null');
  return store.mutateKey(KEYS.settings, (raw) => defaultColorPatch(raw, color), { name: 'setDefaultColor' });
}

// ---------------------------------------------------------------------------------------------------------------------
// Icons and the default icon (they hold files)
// ---------------------------------------------------------------------------------------------------------------------

/** The target key, read first in a hold that will protect: `{ value }`, or `{ result }` for a key that can't be read or is malformed. */
function readKey(tx, key) {
  let raw;
  try {
    raw = tx.env.local.get(key);
  } catch (error) {
    return { result: { status: 'failed', cause: 'unavailable', error, ctx: {} } };
  }
  const verdict = readVerdict(key, raw);
  return verdict.state === 'unreadable' ? { result: refused('malformed', { key }) } : { value: verdict.value };
}

/**
 * Protect `id`, look that its record exists, then `write()`, all in this hold (§4.8). When the protect wrote and `write` did not, the
 * protected set is recomputed before the hold ends. Resolves `write()`'s result, or `refused` / `file-gone`, or the failed look.
 */
async function withHeldFile(tx, id, write) {
  const hold = await holdFiles(tx.held, tx.env, [id]);
  let result;
  if (hold.status === 'held') result = await write();
  else if (hold.status === 'gone') result = refused('file-gone', { ids: hold.ids });
  else result = { status: 'failed', cause: hold.cause, stage: hold.stage, error: hold.error, ctx: {} };
  if (hold.added && result.status !== 'written' && isHeld(tx.held)) await recomputeProtected(tx.held, tx.env);
  return result;
}

/** The icon tile of a record that exists: decide on the tiles, then hold the file and write. */
function addIconTile(store, id, options = {}) {
  return store.run('saveIconTile', async (tx) => {
    const tiles = readKey(tx, KEYS.tiles);
    if (tiles.result !== undefined) return tiles.result;
    const patch = tilePatch(tiles.value, 'icons', { add: id });
    if (patch.next === null) return stopped(patch.why);
    return withHeldFile(tx, id, async () => (await applyTile(tilesInHold(tx), 'icons', { add: id })).result);
  }, { needsFiles: true, ...options });
}

/** Why no icon tile could be written now (the store's gate, then the field's own state), or null: then no file is put for nothing. */
function refusalBeforePut(store) {
  const state = store.state();
  if (state.phase === 'closed') return refused('closed');
  if (state.phase === 'new' || state.phase === 'loading') return refused('not-loaded');
  if (state.phase === 'read-only') return refused('read-only', { why: state.readOnly });
  if (state.pendingForeign !== null) return refused('foreign-pending');
  if (store.fileStore() === null || state.files !== 'available') return refused('files', { cause: state.filesCause });
  const verdict = readVerdict(KEYS.tiles, store.group(KEYS.tiles).raw);
  if (verdict.state === 'unreadable') return refused('malformed', { key: KEYS.tiles });
  return tilesView(verdict.value).unknown.includes('icons') ? refused('unknown-entries') : null;
}

/** A picture not stored yet: one put under an id chosen first, then its tile; the record is kept only when the tile was written. */
async function putIconTile(store, blob) {
  const refusal = refusalBeforePut(store);
  if (refusal !== null) return refusal;
  const files = store.fileStore();
  const id = newFileId();
  const name = typeof blob.name === 'string' ? blob.name : '';
  const put = await putPlan(files, [{ blob, name, type: blob.type || DEFAULT_TYPE }], [id]);
  if (!put.ok) return { status: 'failed', cause: put.cause, error: put.error, stage: 'files', ctx: {}, id };
  const result = await addIconTile(store, id, { counted: false });
  if (result.status !== 'written') cleanUp(files, [id]); // nothing references it: only this call knows the id
  return { ...result, id };
}

/**
 * Saves an icon tile. `source` is exactly `{ id }` (an existing file record) or `{ blob }` (a picture to store first; counted whole as a
 * save). The result carries `id`.
 */
export async function saveIconTile(store, source) {
  checkStore('saveIconTile', store, ['run', 'state', 'group', 'fileStore', 'track']);
  const names = isObj(source) ? Object.keys(source) : [];
  const byId = names.length === 1 && names[0] === 'id' && isFileId(source.id);
  const byBlob = names.length === 1 && names[0] === 'blob' && isBlob(source.blob);
  if (!byId && !byBlob) throw fail('saveIconTile', 'source must be { id } or { blob }');
  if (byBlob) return store.track(putIconTile(store, source.blob), 'save');
  const { id } = source;
  return { ...(await addIconTile(store, id)), id };
}

/**
 * Removes an icon tile, and clears the default icon when it is this one, in one hold. A written result carries
 * `removed: { value, index, wasDefault }` for the Undo. When only the second write fails the result is still `written`, `wasDefault: false`:
 * the default keeps its own hold on the file.
 */
export async function removeIconTile(store, id) {
  checkStore('removeIconTile', store, ['run']);
  if (!isFileId(id)) throw fail('removeIconTile', 'id must be a file id');
  return store.run('removeIconTile', async (tx) => {
    const { result, index } = await applyTile(tilesInHold(tx), 'icons', { remove: id });
    if (result.status !== 'written') return result;
    const cleared = await tx.patchKey(KEYS.settings, (raw) => (
      Object.hasOwn(raw, 'defaultIconId') && raw.defaultIconId === id ? defaultIconPatch(raw, null) : null));
    return { ...result, removed: { value: id, index, wasDefault: cleared.status === 'written' } };
  }, { needsFiles: true });
}

/** No default icon is set: the one state an Undo may set the removed default over. */
const noDefault = (raw) => !Object.hasOwn(raw, 'defaultIconId') || raw.defaultIconId === null;

/**
 * Puts a removed icon tile back at its old place, and the default with it when the removal cleared it and there is still none. A tile that
 * is already there doesn't stop the default's step; a refused or failed tile write does. `written` when either key was written, else
 * `noop`, plus `defaultRestored`: `true`, `false` (its write failed or was refused) or `null` (nothing to restore).
 */
export async function restoreIconTile(store, removed) {
  checkStore('restoreIconTile', store, ['run']);
  if (!isObj(removed) || !isFileId(removed.value) || !isIndex(removed.index) || typeof removed.wasDefault !== 'boolean') {
    throw fail('restoreIconTile', 'removed must be what removeIconTile gave');
  }
  const { value: id, index, wasDefault } = removed;
  const result = await store.run('restoreIconTile', async (tx) => {
    const tiles = readKey(tx, KEYS.tiles);
    if (tiles.result !== undefined) return tiles.result;
    const patch = tilePatch(tiles.value, 'icons', { add: id, index });
    if (patch.why === 'unknown') return stopped(patch.why);

    let wanted = false;
    let defaultRestored = null;
    if (wasDefault) {
      const settings = readKey(tx, KEYS.settings);
      if (settings.result !== undefined) defaultRestored = false;
      else wanted = noDefault(settings.value);
    }
    if (patch.next === null && !wanted) return { ...noop('present'), defaultRestored };

    return withHeldFile(tx, id, async () => {
      let tile = noop('present');
      if (patch.next !== null) {
        tile = (await applyTile(tilesInHold(tx), 'icons', { add: id, index })).result;
        if (tile.status === 'refused' || tile.status === 'failed') return tile;
      }
      if (!wanted) return { ...tile, defaultRestored };
      const set = await tx.patchKey(KEYS.settings, (raw) => (noDefault(raw) ? defaultIconPatch(raw, id) : null));
      if (set.status === 'noop') return { ...tile, defaultRestored: null };
      if (set.status !== 'written') return { ...tile, defaultRestored: false };
      return { ...(tile.status === 'written' ? tile : set), defaultRestored: true };
    });
  }, { needsFiles: true });
  return { defaultRestored: null, ...result };
}

/** Sets the default icon to an existing file record, or clears it (`null`). */
export async function setDefaultIcon(store, id) {
  checkStore('setDefaultIcon', store, ['run']);
  if (id !== null && !isFileId(id)) throw fail('setDefaultIcon', 'id must be a file id or null');
  return store.run('setDefaultIcon', async (tx) => {
    const write = () => tx.patchKey(KEYS.settings, (raw) => defaultIconPatch(raw, id));
    if (id === null) return write();
    const settings = readKey(tx, KEYS.settings);
    if (settings.result !== undefined) return settings.result;
    if (defaultIconPatch(settings.value, id) === null) return noop('present');
    return withHeldFile(tx, id, write);
  }, { needsFiles: true });
}
