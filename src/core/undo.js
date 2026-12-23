// src/core/undo.js (v1.2.4, roadmap §7 v1.2.4, §4.3 "Undo is a content change too", §4.4): undo as inverse patches through the store.
//
// Each function takes the store and the result(s) of the action it undoes, makes ONE store write and resolves the store's result with
// what the undo did. The UI keeps the results while its toast is shown (v1.3.2).
//
//   - `undoUpdates(store, results, { unique })`: the inverse of `updateItem` (and v1.5.2 `rescheduleItem`) results (`before` and `after`). A field
//     goes back only while the fresh item still holds what the action wrote (a compare-and-swap per field): a field another tab or action
//     changed since is kept and reported. The restored item gets one fresh `updatedAt` (an undo is a content change, §4.3). `unique: true`
//     (v1.5.2) skips an item whose id more than one entry holds.
//   - `undoRemoval(store, removed)`: `reinsertItems`, each item back at its recorded index while the list is still `size` long and holds none
//     of the items, else at its recorded neighbour; byte for byte, stamping nothing.
//   - `undoMoves(store, results)`: each `moveItem` result's `from` place, in reverse order, stamping nothing.
//   - `undoSwap(store, result)` (v1.4.2): a `swapItems` result's Undo, one write: the two items' CURRENT positions exchanged while both stand in the
//     order the swap left them, else each item back to its `from` place (`undoMoves`' rule); stamps nothing.
//   - `undoDuplicate(store, result)` (v1.3.6): removes the copy a `duplicateItem` result names, only while it is still byte for byte what was written.
//   - `undoAdd(store, result)` (v1.3.7): the same for the item an `addItem` result names (a New or Save as new of the task dialog).
//   - `attachmentsInverse(current, desired)`: the pure helper that works out an attachments list's inverse.
//
// It must never: write a storage key itself (every `hw.tasks` write is the store's), take the lock (only the store's operations do),
// overwrite a field another writer changed after the action, strip inline data (the store's guard refuses it, so an inline item is
// skipped here), log, call `alert`, `confirm` or `prompt`, touch `document` or `window`, or put a stored value in an error message. A
// caller's mistake is a TypeError that names the function and the argument; a storage failure is the store's result.

import { ITEM_FIELDS, LEGACY_INLINE, REMOVABLE_FIELDS, findItemIndex, holdsInlineData, isInlineAttachment, isObj, moveInList, patchItem } from './schema.js';

const fail = (fn, what) => new TypeError(`${fn}: ${what}`);

const isNonEmptyString = (v) => typeof v === 'string' && v !== '';
const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');

function checkStore(fn, store, names) {
  if (!isObj(store) || names.some((n) => typeof store[n] !== 'function')) throw fail(fn, 'store must be a store');
}

// ---------- attachments ----------

/**
 * The inverse of an attachments change: how to turn the `current` list into the `desired` one with `patchItem`'s rules. `{ entries,
 * removeAttachmentIds }` (`patch.attachments` and the option of that name), or `null` when the list can't be restored (the undo skips the
 * field). A `current` that is not an array counts as `[]`.
 *
 * Each desired entry in order: an object with a non-empty string `id` and no own `dataURL` takes the first unused current entry that is an
 * object with that id (the fresh object), else it is a new reference `{ id }` plus `name` and `type` when they are strings; any other
 * entry (a non-object, an inline entry, an empty object, an entry with both `id` and `dataURL`) takes the first unused current entry with
 * the same `JSON.stringify` (the fresh object; a primitive as itself), else the list is not restorable (`patchItem` refuses a new entry
 * that holds data). Every current entry left over: a reference (an object, not inline, with a non-empty string `id`) is named in
 * `removeAttachmentIds`; an object, not inline, whose `id` is falsy may be left out; anything else (a non-object, an inline entry, an
 * object with a truthy non-string `id`) makes the list not restorable, because `patchItem` refuses to drop it.
 */
export function attachmentsInverse(current, desired) {
  if (!Array.isArray(desired)) throw fail('attachmentsInverse', 'desired must be an array');
  const cur = Array.isArray(current) ? current : [];
  const used = new Array(cur.length).fill(false);
  const printed = new Array(cur.length).fill(undefined);
  const printedAt = (i) => {
    if (printed[i] === undefined) {
      try {
        printed[i] = JSON.stringify(cur[i]) ?? null;
      } catch {
        printed[i] = null;
      }
    }
    return printed[i];
  };
  const entries = [];
  for (const d of desired) {
    if (isObj(d) && isNonEmptyString(d.id) && !Object.hasOwn(d, 'dataURL')) {
      const at = cur.findIndex((c, i) => !used[i] && isObj(c) && c.id === d.id);
      if (at >= 0) {
        used[at] = true;
        entries.push(cur[at]);
      } else {
        const ref = { id: d.id };
        if (typeof d.name === 'string') ref.name = d.name;
        if (typeof d.type === 'string') ref.type = d.type;
        entries.push(ref);
      }
      continue;
    }
    let text;
    try {
      text = JSON.stringify(d);
    } catch {
      return null;
    }
    if (text === undefined) return null;
    const at = cur.findIndex((c, i) => !used[i] && printedAt(i) === text);
    if (at < 0) return null;
    used[at] = true;
    entries.push(cur[at]);
  }
  const removeAttachmentIds = [];
  for (let i = 0; i < cur.length; i++) {
    if (used[i]) continue;
    const c = cur[i];
    if (!isObj(c) || isInlineAttachment(c)) return null;
    if (isNonEmptyString(c.id)) removeAttachmentIds.push(c.id);
    else if (c.id) return null;
  }
  return { entries, removeAttachmentIds };
}

// ---------- undoUpdates ----------

function checkUpdateResults(results) {
  if (!Array.isArray(results)) throw fail('undoUpdates', 'results must be an array');
  for (const r of results) {
    const ok = isObj(r) && r.status === 'written' && typeof r.id === 'string'
      && isObj(r.before) && isObj(r.before.values) && isStringArray(r.before.absent)
      && isObj(r.after) && isObj(r.after.values) && isStringArray(r.after.absent);
    if (!ok) throw fail('undoUpdates', 'every result must be a written updateItem result with id, before and after');
  }
}

/** The state of a field in an item: `absent`, or the print of its value. */
function stateOf(item, name) {
  if (!Object.hasOwn(item, name)) return { absent: true };
  try {
    return { absent: false, text: JSON.stringify(item[name]) };
  } catch {
    return null;
  }
}

function sameState(a, b) {
  return a !== null && b !== null && a.absent === b.absent && a.text === b.text;
}

const afterStateOf = (after, name) => {
  if (Object.hasOwn(after.values, name)) {
    try {
      return { absent: false, text: JSON.stringify(after.values[name]) };
    } catch {
      return null;
    }
  }
  return after.absent.includes(name) ? { absent: true } : null;
};

/** What an absent-before field goes back to (item 19): a removal, or the value both apps show for an absent field. */
function absentTarget(name) {
  if (REMOVABLE_FIELDS.includes(name)) return { remove: true };
  if (name === 'title' || name === 'description' || name === 'due') return { value: '' };
  if (name === 'iconId') return { value: null };
  if (name === 'completed') return { value: false };
  if (name === 'attachments') return { value: [] };
  return null;
}

/**
 * Undoes `updateItem` (and `rescheduleItem`) results (each `written`, with `id`, `before: { values, absent }` and `after: { values, absent }`) in one `mutateTasks`
 * write, handling the results in reverse order on the freshly read list. A field is restored only while the item still holds what the
 * action wrote (present with the same JSON, or absent); otherwise it is skipped with reason `'changed'`. `completed` and `completedAt` are
 * restored together or skipped together. An inline item is skipped whole (`'inline'`), a leftover legacy inline key `'legacy'`, a name
 * no rule restores `'unknown'`, an attachments list `attachmentsInverse` can't restore `'attachments'`, and an item `patchItem` refuses
 * `'refused'`. The restored item gets one fresh `updatedAt` for the whole undo; `id` and `updatedAt` are never restored.
 *
 * `unique: true` (v1.5.2, optional; default false) skips an item whose id more than one object entry holds (reason `'repeated'` for every field):
 * the first entry might not be the one the action wrote.
 *
 * Resolves the store's result plus `{ restored: [{ id, fields }], skipped: [{ id, fields: [{ name, reason }] }], missing: [ids] }` (all
 * three empty on a refusal or a failure); `noop` when nothing was restored.
 */
export async function undoUpdates(store, results, options = {}) {
  checkStore('undoUpdates', store, ['mutateTasks']);
  checkUpdateResults(results);
  if (!isObj(options) || Array.isArray(options)) throw fail('undoUpdates', 'options must be an object');
  const { unique = false } = options;
  if (typeof unique !== 'boolean') throw fail('undoUpdates', 'options.unique must be a boolean');
  let report = { restored: [], skipped: [], missing: [] };
  let ran = false;
  const apply = (list) => {
    ran = true;
    report = { restored: [], skipped: [], missing: [] };
    const now = Date.now();
    let touched = false;
    for (let k = results.length - 1; k >= 0; k--) {
      const r = results[k];
      const at = findItemIndex(list, r.id);
      if (at < 0) {
        report.missing.push(r.id);
        continue;
      }
      const item = list[at];
      const names = [...new Set([...Object.keys(r.before.values), ...r.before.absent])].filter((n) => n !== 'updatedAt' && n !== 'id');
      const skipped = [];
      const wanted = [];
      if (unique && sharesId(list, r.id)) {
        for (const name of names) skipped.push({ name, reason: 'repeated' });
      } else if (holdsInlineData(item)) {
        for (const name of names) skipped.push({ name, reason: 'inline' });
      } else {
        for (const name of names) {
          if (LEGACY_INLINE.includes(name)) {
            skipped.push({ name, reason: 'legacy' });
            continue;
          }
          const hereAfter = afterStateOf(r.after, name);
          if (!sameState(stateOf(item, name), hereAfter)) {
            skipped.push({ name, reason: 'changed' });
            continue;
          }
          wanted.push(name);
        }
        // `completed` and `completedAt` go together
        const pair = ['completed', 'completedAt'];
        if (pair.every((n) => names.includes(n)) && pair.some((n) => skipped.some((s) => s.name === n && s.reason === 'changed'))) {
          for (const n of pair) {
            const at2 = wanted.indexOf(n);
            if (at2 >= 0) {
              wanted.splice(at2, 1);
              skipped.push({ name: n, reason: 'changed' });
            }
          }
        }
      }
      const restore = {};
      const remove = [];
      const patch = {};
      let removeAttachmentIds = [];
      const restoredNames = [];
      for (const name of wanted) {
        if (name === 'attachments') {
          const desired = Object.hasOwn(r.before.values, 'attachments') ? r.before.values.attachments : [];
          const inverse = Array.isArray(desired) ? attachmentsInverse(item.attachments, desired) : null;
          if (inverse === null) {
            skipped.push({ name, reason: 'attachments' });
            continue;
          }
          patch.attachments = inverse.entries;
          removeAttachmentIds = inverse.removeAttachmentIds;
          restoredNames.push(name);
        } else if (Object.hasOwn(r.before.values, name)) {
          if (!Object.hasOwn(ITEM_FIELDS, name)) {
            skipped.push({ name, reason: 'unknown' });
            continue;
          }
          restore[name] = r.before.values[name];
          restoredNames.push(name);
        } else {
          const target = absentTarget(name);
          if (target === null) skipped.push({ name, reason: 'unknown' });
          else {
            if (target.remove) remove.push(name);
            else restore[name] = target.value;
            restoredNames.push(name);
          }
        }
      }
      if (restoredNames.length > 0) {
        try {
          list[at] = patchItem(item, { ...patch, updatedAt: now }, { restore, remove, removeAttachmentIds });
          touched = true;
          report.restored.push({ id: r.id, fields: restoredNames });
        } catch (err) {
          if (!(err instanceof TypeError)) throw err;
          for (const name of restoredNames) skipped.push({ name, reason: 'refused' });
        }
      }
      if (skipped.length > 0) report.skipped.push({ id: r.id, fields: skipped });
    }
    return touched ? list : null;
  };
  const res = await store.mutateTasks(apply, { name: 'undo' });
  const reported = ran && (res.status === 'written' || res.status === 'noop');
  return { ...res, restored: reported ? report.restored : [], skipped: reported ? report.skipped : [], missing: reported ? report.missing : [] };
}

// ---------- undoRemoval ----------

/**
 * Undoes `deleteItems`', `clearCompleted`'s or several such results' deletions: `removed` is the concatenation, in removal order, of their
 * `removed` arrays. The store's `reinsertItems` puts each item back at its recorded index while the list is still `size` long and holds none of
 * the items (the exact path, v1.4.3, B38), else at its recorded neighbour (an item whose id is in the list again is skipped) and stamps nothing, so a delete and its undo leave `hw.tasks` byte for byte (§4.3: the undo of a delete is not a content change).
 */
export async function undoRemoval(store, removed) {
  checkStore('undoRemoval', store, ['reinsertItems']);
  if (!Array.isArray(removed)) throw fail('undoRemoval', 'removed must be an array');
  return store.reinsertItems(removed);
}

// ---------- undoMoves ----------

function checkMoveResults(results) {
  if (!Array.isArray(results)) throw fail('undoMoves', 'results must be an array');
  for (const r of results) {
    const ok = isObj(r) && r.status === 'written' && (typeof r.id === 'string' || r.id === null)
      && isObj(r.from) && (r.from.before === undefined || Array.isArray(r.from.before)) && (r.from.after === undefined || Array.isArray(r.from.after));
    if (!ok) throw fail('undoMoves', 'every result must be a written moveItem result with id and from');
  }
}

/** Whether more than one object entry of `list` holds `id` (the first-entry lookups would pick one of the twins). */
function sharesId(list, id) {
  let n = 0;
  for (const e of list) if (isObj(e) && e.id === id && ++n > 1) return true;
  return false;
}

/**
 * The one rule of a reorder's Undo, for `undoMoves` and `undoSwap`'s fallback: the item `id` (the first entry with that id) goes back to the
 * place `from` recorded, by `moveInList`; gone is `missing`, an inline item `skipped` (the store's guard does not see a move). Reports into
 * `report` and changes `list` in place.
 */
function putBack(list, id, from, report, exact) {
  const at = findItemIndex(list, id);
  if (at < 0) {
    report.missing.push(id);
    return;
  }
  const item = list[at];
  // an inline item, or an id another entry holds too (the first entry might not be the one that was moved), is skipped
  if (holdsInlineData(item) || sharesId(list, id)) {
    report.skipped.push(id);
    return;
  }
  // v1.4.2 (fix1, FX12-1): a top or bottom result's exact inverse: still at the edge it moved to and the list is as long as the write left it
  if (exact && at === (exact.edge === 'top' ? 0 : exact.size - 1) && list.length === exact.size) {
    if (at !== exact.index) {
      list.splice(at, 1);
      list.splice(exact.index, 0, item);
      report.moved.push(id);
    }
    return;
  }
  const to = moveInList(list, item, { before: from.before ?? [], after: from.after ?? [] });
  if (to !== at) report.moved.push(id);
}

/**
 * Undoes `moveItem` results (each `written`, with `id` and `from: { before, after }`) in one `mutateTasks` write, in reverse order: each item
 * goes back to the place its result recorded, by classic's rule (`moveInList`); a v1.4.2 top or bottom result (`edge`, `index`, `size`) first
 * tries the exact inverse: while the item still stands at that edge and the list is `size` long it is spliced back to `index` (an id-less or
 * `null` entry next to it cannot be named in `from`), else the neighbour rule. An id held by more than one object entry is `skipped`. There is no compare-and-swap: the order holds no data, and an
 * item another tab moved since goes back to where this action found it. A result with no id is reported `missing` as `null` without a lookup;
 * an inline item is skipped (the store's guard does not see a move). Stamps nothing (§4.3: reordering is not a content change).
 *
 * Resolves the store's result plus `{ moved: [ids], skipped: [ids], missing: [ids or null] }` (empty on a refusal or a failure); `noop` when
 * nothing moved.
 */
export async function undoMoves(store, results) {
  checkStore('undoMoves', store, ['mutateTasks']);
  checkMoveResults(results);
  let report = { moved: [], skipped: [], missing: [] };
  let ran = false;
  const apply = (list) => {
    ran = true;
    report = { moved: [], skipped: [], missing: [] };
    for (let k = results.length - 1; k >= 0; k--) {
      const r = results[k];
      if (r.id === null) {
        report.missing.push(null);
        continue;
      }
      putBack(list, r.id, r.from, report, (r.edge === 'top' || r.edge === 'bottom') && isIndex(r.index) && isIndex(r.size) ? r : null);
    }
    return report.moved.length > 0 ? list : null;
  };
  const res = await store.mutateTasks(apply, { name: 'undo' });
  const reported = ran && (res.status === 'written' || res.status === 'noop');
  return { ...res, moved: reported ? report.moved : [], skipped: reported ? report.skipped : [], missing: reported ? report.missing : [] };
}

// ---------- undoSwap (v1.4.2) ----------

const isPlace = (p) => isObj(p) && (p.before === undefined || Array.isArray(p.before)) && (p.after === undefined || Array.isArray(p.after));
const isIndex = (n) => Number.isSafeInteger(n) && n >= 0;

function checkSwapResult(result) {
  const ok = isObj(result) && result.status === 'written'
    && Array.isArray(result.ids) && result.ids.length === 2 && isNonEmptyString(result.ids[0]) && isNonEmptyString(result.ids[1]) && result.ids[0] !== result.ids[1]
    && Array.isArray(result.at) && result.at.length === 2 && isIndex(result.at[0]) && isIndex(result.at[1]) && result.at[0] !== result.at[1]
    && Array.isArray(result.from) && result.from.length === 2 && isPlace(result.from[0]) && isPlace(result.from[1]);
  if (!ok) throw fail('undoSwap', 'result must be a written swapItems result with ids, at and from');
}

/**
 * Undoes a `swapItems` result (`status: 'written'`, with `ids: [a, b]`, `at: [i, j]` and `from`) in one `mutateTasks` write (`name: 'undo'`),
 * stamping nothing. While `a` and `b` are each found in the fresh list (the first entry with the id), neither holds inline data and the two
 * still stand in the order the swap left them (`b` before `a` when `at[0] < at[1]`, else after it), their CURRENT positions are exchanged:
 * everything else stays, whatever another tab added, deleted or moved meanwhile. Otherwise (one gone or inline, or another writer moved one
 * past the other) `undoMoves`' rule per id, `a` then `b`: gone is `missing`, inline `skipped`, else back to its `from` place. `at` is only
 * read for the relative order, never used as an index here.
 *
 * Resolves the store's result plus `{ moved: [ids], skipped: [ids], missing: [ids] }` (empty on a refusal or a failure); `noop` when nothing moved.
 */
export async function undoSwap(store, result) {
  checkStore('undoSwap', store, ['mutateTasks']);
  checkSwapResult(result);
  const [a, b] = result.ids;
  let report = { moved: [], skipped: [], missing: [] };
  let ran = false;
  const apply = (list) => {
    ran = true;
    report = { moved: [], skipped: [], missing: [] };
    const ia = findItemIndex(list, a);
    const ib = findItemIndex(list, b);
    const stands = ia >= 0 && ib >= 0 && !holdsInlineData(list[ia]) && !holdsInlineData(list[ib]) && !sharesId(list, a) && !sharesId(list, b) && (result.at[0] < result.at[1] ? ib < ia : ib > ia);
    if (stands) {
      const first = list[ia];
      list[ia] = list[ib];
      list[ib] = first;
      report.moved.push(a, b);
      return list;
    }
    putBack(list, a, result.from[0], report);
    putBack(list, b, result.from[1], report);
    return report.moved.length > 0 ? list : null;
  };
  const res = await store.mutateTasks(apply, { name: 'undo' });
  const reported = ran && (res.status === 'written' || res.status === 'noop');
  return { ...res, moved: reported ? report.moved : [], skipped: reported ? report.skipped : [], missing: reported ? report.missing : [] };
}

// ---------- undoDuplicate (v1.3.6) and undoAdd (v1.3.7) ----------

/**
 * The shared body of `undoDuplicate` and `undoAdd`: one `mutateTasks` write (`name`) that removes the item `result` names, only while its fresh
 * `JSON.stringify` still equals `result.json` (a compare-and-swap: an item another tab or action changed since is kept, and one that is gone is
 * `missing`). Stamps nothing. Resolves the store's result plus `{ removed: [id], kept: [id], missing: [id] }` (empty on a refusal or a failure).
 */
async function undoCreated(fn, name, kind, store, result) {
  checkStore(fn, store, ['mutateTasks']);
  if (!isObj(result) || result.status !== 'written' || !isNonEmptyString(result.id) || typeof result.json !== 'string') {
    throw fail(fn, `result must be a written ${kind} result with an id and a json`);
  }
  const { id, json } = result;
  let report = { removed: [], kept: [], missing: [] };
  let ran = false;
  const apply = (list) => {
    ran = true;
    report = { removed: [], kept: [], missing: [] };
    const at = findItemIndex(list, id);
    if (at < 0) {
      report.missing.push(id);
      return null;
    }
    let printed;
    try {
      printed = JSON.stringify(list[at]);
    } catch {
      printed = null; // too deeply nested to print: it is not what was written
    }
    if (printed !== json) {
      report.kept.push(id);
      return null;
    }
    list.splice(at, 1);
    report.removed.push(id);
    return list;
  };
  const res = await store.mutateTasks(apply, { name });
  const reported = ran && (res.status === 'written' || res.status === 'noop');
  return { ...res, removed: reported ? report.removed : [], kept: reported ? report.kept : [], missing: reported ? report.missing : [] };
}

/**
 * Undoes a `duplicateItem` result (`status: 'written'`, with the copy's `id` and `json`) in one `mutateTasks` write (`name:
 * 'undo-duplicate'`): the copy is removed only while its fresh `JSON.stringify` still equals `result.json`. The files the copy referenced are
 * freed by the store's own rule (none while the original still references them). A `result` that is not a written `duplicateItem` result is a
 * TypeError.
 */
export function undoDuplicate(store, result) {
  return undoCreated('undoDuplicate', 'undo-duplicate', 'duplicateItem', store, result);
}

/**
 * Undoes an `addItem` result (v1.3.7: the dialog's New and Save as new; `status: 'written'`, with the new item's `id` and `json`) in one
 * `mutateTasks` write (`name: 'undo-add'`), as `undoDuplicate` does: the item is removed only while it is still byte for byte what was written.
 * The new item's files are freed by the store (queued for 24 h, §4.8) unless another item still references them. A `result` that is not a
 * written `addItem` result is a TypeError.
 */
export function undoAdd(store, result) {
  return undoCreated('undoAdd', 'undo-add', 'addItem', store, result);
}
