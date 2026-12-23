// src/ui/sort.js (v1.3.6, item 10; roadmap sections 4.5 and 5): the page's one sort controller. It reads the effective sort (the stored
// `sort` of `mp.settings`, else classic's `hw.sort` seeded when shown, `sortOf`), follows another tab's and classic's changes, and stores a
// user's change through the store. The model is src/fx/control.js, which does the same for the particle values.
//
// It never writes at creation, at a refresh or on an event: only `change` writes, and only through `store.mutateKey` (so `mp.settings` keeps
// its one writer, store.js, and its read-modify-write; `hw.sort` is read inside the apply, in the store's synchronous in-lock step, so it is
// fresh, and is never written). A refusal or a failure is a result, never a throw or a rejection. No DOM, no storage word (the mode's own
// `local` is passed in: preview mode passes the copy's, never the real adapter), no log. A caller's mistake is a TypeError that names the
// function and the argument, never a value.
//
//   const sort = createSortControl({ local });
//   sort.state()     frozen { sort, stored, source }: `sort` one of manual, dueAsc, dueDesc, title; `stored` whether `mp.settings` holds it
//                    (false: seeded from `hw.sort` or the default); `source` is 'stored' or 'page' (shown before its save settled)
//   sort.change(s)   shows `s` at once (source 'page'), then writes; resolves { status: 'saved' | 'unchanged' | 'page-only' | 'failed', cause? }
//   sort.connect(store), sort.refresh(), sort.onChange(fn) -> unsubscribe (fn gets the new state, only when something shown changed)
//
// v1.4.0 (item 11): `createFilterControl({ local })` is the same controller for the type filter (`filterType` of `mp.settings`: all, tasks, events), over
// `filterTypeOf` and `filterTypePatch`, with no classic seed. `state()` is `{ type, stored, source }`; `change(type)` shows it at once, then writes through
// `store.mutateKey` (name `filterType`) only when it differs from what is shown by storage; `connect`, `refresh` and `onChange` as the sort's. It never writes at
// creation, at a refresh or on an event.
//
// v1.4.1 (item 8): `createCreatedControl({ local })` is the same controller for "Show date created" (`showCreated` of `mp.settings`, over `showCreatedOf` and
// `showCreatedPatch`, no classic seed): `state()` is `{ on, stored, source }`, `change(on)` takes a boolean. Both share one private factory (`createSettingControl`).
//
// v1.4.3 (item 8): `createToolbarSearchControl({ local })` is the same controller for the toolbar Search setting (`toolbarSearch` of `mp.settings`, over `toolbarSearchOf`
// and `toolbarSearchPatch`, no classic seed): `state()` is `{ on, stored, source }`, `change(on)` takes a boolean and writes only on a user's change (name `toolbarSearch`).
//
// v1.5.0 (item 2): `createViewControl({ local })` is the same controller for the List | Calendar view (`view` of `mp.settings`, over `viewOf` and `viewPatch`, no classic
// seed): `state()` is `{ view, stored, source }`, `change(view)` takes 'list' or 'calendar' and writes only on a user's change (name `view`).
//
// v1.5.1 (item 1): `createCalendarModeControl({ local })` is the same controller for the calendar's Month | Week (`calendarMode` of `mp.settings`, over `calendarModeOf`
// and `calendarModePatch`, no classic seed): `state()` is `{ mode, stored, source }`, `change(mode)` takes 'month' or 'week' and writes only on a user's change (name
// `calendarMode`).

import {
  CALENDAR_MODES, FILTER_TYPES, KEYS, SORTS, SORT_SEED_KEY, VIEW_CHOICES, calendarModeOf, calendarModePatch, filterTypeOf, filterTypePatch, readVerdict, showCreatedOf,
  showCreatedPatch, sortOf, sortPatch, toolbarSearchOf, toolbarSearchPatch, viewOf, viewPatch,
} from '../core/schema.js';

export const SORT_NOT_SAVED = "Couldn't save the sort, so it applies to this page only.";
export const FILTER_NOT_SAVED = "Couldn't save the filter, so it applies to this page only.";
export const CREATED_NOT_SAVED = "Couldn't save “Show date created”, so it shows on this page only.";
export const SEARCH_NOT_SAVED = "Couldn't save “Search in the toolbar”, so it shows on this page only.";
export const VIEW_NOT_SAVED = "Couldn't save the view, so it applies to this page only.";
export const MODE_NOT_SAVED = "Couldn't save Month or Week, so it applies to this page only.";

const FOLLOWED_KEYS = Object.freeze([KEYS.settings, SORT_SEED_KEY]);

const typeError = (fn, what) => new TypeError(`${fn}: ${what}`);
const hasFunctions = (v, names) => v !== null && typeof v === 'object' && names.every((n) => typeof v[n] === 'function');
const throwLater = (err) => setTimeout(() => { throw err; });

/** What the store's `mutateKey` result means to the page: `{ status: 'saved' | 'unchanged' }` or `{ status: 'failed', cause }`. */
function statusOf(res) {
  if (res === null || typeof res !== 'object') return Object.freeze({ status: 'failed', cause: 'unexpected' });
  if (res.status === 'written') return Object.freeze({ status: 'saved' });
  if (res.status === 'noop') return Object.freeze({ status: 'unchanged' });
  if (res.status === 'refused' && typeof res.reason === 'string') return Object.freeze({ status: 'failed', cause: res.reason });
  if (res.status === 'failed' && typeof res.cause === 'string') return Object.freeze({ status: 'failed', cause: res.cause });
  return Object.freeze({ status: 'failed', cause: 'unexpected' });
}

export function createSortControl(options) {
  if (options === null || typeof options !== 'object') throw typeError('createSortControl', 'options must be an object');
  const { local } = options;
  if (!hasFunctions(local, ['get', 'onChange'])) throw typeError('createSortControl', 'local must have get and onChange');

  let store = null;
  let shown = Object.freeze({ sort: 'manual', stored: false, source: 'stored' });
  let inflight = 0;
  let stale = false;
  const listeners = new Set();

  const read = (key) => {
    try {
      const v = local.get(key);
      return typeof v === 'string' ? v : null;
    } catch {
      return null; // a read that throws counts as absent
    }
  };

  function readSettings() {
    const verdict = readVerdict(KEYS.settings, read(KEYS.settings));
    return verdict.state === 'unreadable' ? {} : verdict.value;
  }

  const state = () => shown;

  function notify() {
    for (const fn of [...listeners]) {
      try {
        fn(shown);
      } catch (err) {
        throwLater(err);
      }
    }
  }

  /** Make `next` (a sort, and whether storage holds it) the page's value, from `source`; the listeners hear of it only when something shown changed. */
  function show(sort, stored, source) {
    const changed = sort !== shown.sort || stored !== shown.stored || source !== shown.source;
    if (!changed) return;
    shown = Object.freeze({ sort, stored, source });
    notify();
  }

  /** Read what storage says now and show it. Writes nothing. */
  function refresh() {
    const v = sortOf(readSettings(), read(SORT_SEED_KEY));
    show(v.sort, v.stored, 'stored');
  }

  function connect(s) {
    if (!hasFunctions(s, ['mutateKey'])) throw typeError('connect', 'store must have a mutateKey function');
    store = s;
  }

  async function save(sort) {
    inflight += 1;
    let result;
    try {
      const res = await store.mutateKey(KEYS.settings, (raw) => sortPatch(raw, read(SORT_SEED_KEY), sort), { name: 'sort' });
      result = statusOf(res);
    } catch {
      result = Object.freeze({ status: 'failed', cause: 'unexpected' }); // never a rejection
    } finally {
      inflight -= 1;
    }
    // The control's own writes fire no storage event in this page: show what storage holds now (the change, or a later write by another tab).
    if (inflight === 0) {
      const wasStale = stale;
      if (result.status !== 'failed' || wasStale) {
        stale = false;
        try {
          refresh();
        } catch (err) {
          throwLater(err);
        }
      }
    }
    return result;
  }

  function change(sort) {
    if (typeof sort !== 'string' || !SORTS.includes(sort)) throw typeError('change', `sort must be one of ${SORTS.join(', ')}`);
    show(sort, shown.stored, 'page'); // a bad sort was a TypeError above, before anything changed
    if (store === null) return Promise.resolve(Object.freeze({ status: 'page-only' }));
    return save(sort);
  }

  function onChange(fn) {
    if (typeof fn !== 'function') throw typeError('onChange', 'fn must be a function');
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }

  refresh();
  local.onChange((e) => {
    const key = e === null || typeof e !== 'object' ? undefined : e.key;
    if (key !== null && key !== undefined && !FOLLOWED_KEYS.includes(key)) return;
    if (inflight > 0) {
      stale = true; // applied when the write settles, so the select never jumps back while the page's own write waits for the lock
      return;
    }
    refresh();
  });

  return Object.freeze({ state, change, connect, refresh, onChange });
}

/**
 * The one controller of a boolean-or-enumerated `mp.settings` field with no classic seed (the type filter's, v1.4.0, and "Show date created", v1.4.1), private: `config` is
 * `{ fn, field, name, initial, valueOf(raw) -> { [field], stored }, patchOf(raw, value), check(value) -> error text or null }`. `state()` is `{ [field], stored, source }`;
 * `change(value)` shows it at once (source `page`), then writes through `store.mutateKey` (name `config.name`) only when it differs from what storage shows; `connect`, `refresh`
 * and `onChange` as the sort's. It never writes at creation, at a refresh or on an event.
 */
function createSettingControl(options, config) {
  const { fn, field, name, initial, valueOf, patchOf, check } = config;
  if (options === null || typeof options !== 'object') throw typeError(fn, 'options must be an object');
  const { local } = options;
  if (!hasFunctions(local, ['get', 'onChange'])) throw typeError(fn, 'local must have get and onChange');

  let store = null;
  let shown = Object.freeze({ [field]: initial, stored: false, source: 'stored' });
  let inflight = 0;
  let stale = false;
  const listeners = new Set();

  const read = (key) => {
    try {
      const v = local.get(key);
      return typeof v === 'string' ? v : null;
    } catch {
      return null; // a read that throws counts as absent
    }
  };

  function readSettings() {
    const verdict = readVerdict(KEYS.settings, read(KEYS.settings));
    return verdict.state === 'unreadable' ? {} : verdict.value;
  }

  const state = () => shown;

  function notify() {
    for (const listener of [...listeners]) {
      try {
        listener(shown);
      } catch (err) {
        throwLater(err);
      }
    }
  }

  function show(value, stored, source) {
    if (value === shown[field] && stored === shown.stored && source === shown.source) return;
    shown = Object.freeze({ [field]: value, stored, source });
    notify();
  }

  /** Read what storage says now and show it. Writes nothing. */
  function refresh() {
    const v = valueOf(readSettings());
    show(v[field], v.stored, 'stored');
  }

  /**
   * The same-tab store's `change` of `mp.settings` (an import, a restore, a Reset, and the control's own write): read storage again, unless a save is in flight. While one
   * is, nothing is read (FX11-2): the page shows the user's last pick, the store's `change` of the save's own write must not put an earlier pick back, and the save's tail
   * reads storage once it is done unless it failed (a failed save keeps the page's value). Writes nothing.
   */
  function refreshFromStore() {
    if (inflight > 0) return;
    refresh();
  }

  function connect(s) {
    if (!hasFunctions(s, ['mutateKey'])) throw typeError('connect', 'store must have a mutateKey function');
    store = s;
  }

  async function save(value) {
    inflight += 1;
    let result;
    try {
      const res = await store.mutateKey(KEYS.settings, (raw) => patchOf(raw, value), { name });
      result = statusOf(res);
    } catch {
      result = Object.freeze({ status: 'failed', cause: 'unexpected' }); // never a rejection
    } finally {
      inflight -= 1;
    }
    if (inflight === 0) {
      const wasStale = stale;
      if (result.status !== 'failed' || wasStale) {
        stale = false;
        try {
          refresh();
        } catch (err) {
          throwLater(err);
        }
      }
    }
    return result;
  }

  function change(value) {
    const problem = check(value);
    if (problem !== null) throw typeError('change', problem);
    show(value, shown.stored, 'page'); // a bad value was a TypeError above, before anything changed
    if (store === null) return Promise.resolve(Object.freeze({ status: 'page-only' }));
    return save(value);
  }

  function onChange(listener) {
    if (typeof listener !== 'function') throw typeError('onChange', 'fn must be a function');
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  refresh();
  local.onChange((e) => {
    const key = e === null || typeof e !== 'object' ? undefined : e.key;
    if (key !== null && key !== undefined && key !== KEYS.settings) return;
    if (inflight > 0) {
      stale = true;
      return;
    }
    refresh();
  });

  return Object.freeze({ state, change, connect, refresh, refreshFromStore, onChange });
}

/** The type filter's controller (v1.4.0, item 11): the twin of `createSortControl` over `filterTypeOf` and `filterTypePatch`; see the header. */
export function createFilterControl(options) {
  return createSettingControl(options, {
    fn: 'createFilterControl',
    field: 'type',
    name: 'filterType',
    initial: 'all',
    valueOf: filterTypeOf,
    patchOf: filterTypePatch,
    check: (type) => (typeof type !== 'string' || !FILTER_TYPES.includes(type) ? `type must be one of ${FILTER_TYPES.join(', ')}` : null),
  });
}

/**
 * "Show date created"'s controller (v1.4.1, item 8): the twin of the type filter's over `showCreatedOf` and `showCreatedPatch` (no classic seed). `state()` is
 * `{ on, stored, source }` (a stored non-boolean shows off with `stored: false` and is never written); `change(on)` takes a boolean (else a TypeError), shows it at
 * once, then writes through `store.mutateKey` (name `showCreated`) only when it differs from what storage shows; resolves `saved`, `unchanged`, `page-only` or `failed`
 * (on `failed` the page's value stays shown, as the filter's does); `connect`, `refresh` and `onChange` as the sort's; `refreshFromStore()` is `refresh` that waits while a save is in flight (the same-tab store's `change`: FX11-2). It never writes at creation, at a refresh or on an event.
 */
export function createCreatedControl(options) {
  return createSettingControl(options, {
    fn: 'createCreatedControl',
    field: 'on',
    name: 'showCreated',
    initial: false,
    valueOf: showCreatedOf,
    patchOf: showCreatedPatch,
    check: (on) => (typeof on !== 'boolean' ? 'on must be a boolean' : null),
  });
}

/**
 * The toolbar Search setting's controller (v1.4.3, item 8): the twin of "Show date created"'s over `toolbarSearchOf` and `toolbarSearchPatch` (no classic seed).
 * `state()` is `{ on, stored, source }` (a stored non-boolean shows off with `stored: false` and is never written); `change(on)` takes a boolean (else a TypeError),
 * shows it at once, then writes through `store.mutateKey` (name `toolbarSearch`) only when it differs from what storage shows; resolves `saved`, `unchanged`,
 * `page-only` or `failed`; `connect`, `refresh`, `refreshFromStore` and `onChange` as the created control's. It never writes at creation, at a refresh or on an event.
 */
export function createToolbarSearchControl(options) {
  return createSettingControl(options, {
    fn: 'createToolbarSearchControl',
    field: 'on',
    name: 'toolbarSearch',
    initial: false,
    valueOf: toolbarSearchOf,
    patchOf: toolbarSearchPatch,
    check: (on) => (typeof on !== 'boolean' ? 'on must be a boolean' : null),
  });
}

/**
 * The List | Calendar view's controller (v1.5.0, item 2): the twin of the type filter's over `viewOf` and `viewPatch` (no classic seed). `state()` is
 * `{ view, stored, source }` (an unknown stored value shows the list with `stored: false` and is never written); `change(view)` takes 'list' or 'calendar' (else a
 * TypeError), shows it at once, then writes through `store.mutateKey` (name `view`) only when it differs from what storage shows; resolves `saved`, `unchanged`,
 * `page-only` or `failed` (the page's view stays). `connect`, `refresh`, `refreshFromStore` and `onChange` as the created control's. It never writes at creation,
 * at a refresh or on an event.
 */
export function createViewControl(options) {
  return createSettingControl(options, {
    fn: 'createViewControl',
    field: 'view',
    name: 'view',
    initial: 'list',
    valueOf: viewOf,
    patchOf: viewPatch,
    check: (view) => (typeof view !== 'string' || !VIEW_CHOICES.includes(view) ? `view must be one of ${VIEW_CHOICES.join(', ')}` : null),
  });
}

/**
 * The calendar's Month | Week controller (v1.5.1, item 1): the twin of the view's over `calendarModeOf` and `calendarModePatch` (no classic seed). `state()` is
 * `{ mode, stored, source }` (an unknown stored value shows the month with `stored: false` and is never written); `change(mode)` takes 'month' or 'week' (else a
 * TypeError), shows it at once, then writes through `store.mutateKey` (name `calendarMode`) only when it differs from what storage shows; resolves `saved`,
 * `unchanged`, `page-only` or `failed` (the page's mode stays). `connect`, `refresh`, `refreshFromStore` and `onChange` as the view's. It never writes at creation,
 * at a refresh or on an event.
 */
export function createCalendarModeControl(options) {
  return createSettingControl(options, {
    fn: 'createCalendarModeControl',
    field: 'mode',
    name: 'calendarMode',
    initial: 'month',
    valueOf: calendarModeOf,
    patchOf: calendarModePatch,
    check: (mode) => (typeof mode !== 'string' || !CALENDAR_MODES.includes(mode) ? `mode must be one of ${CALENDAR_MODES.join(', ')}` : null),
  });
}
