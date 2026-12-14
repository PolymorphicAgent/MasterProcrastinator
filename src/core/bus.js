// src/core/bus.js (v1.2.1; roadmap §3 names it): an in-page publish and subscribe, so the core modules can announce a
// change without the DOM.
//
// What it is: `createBus({ onError })` gives { on, once, emit, listenerCount }. `emit` calls the listeners of a type
// synchronously, in the order they were added; a listener added during an emit is not called by it, one removed during
// it is not called if its turn hasn't come; a listener that throws doesn't stop the others and its error goes to
// `onError` (by default thrown again from a setTimeout, so it is still a page error).
//
// What it must never do: use an EventTarget, a wildcard, or anything across tabs (another tab's changes arrive as
// `storage` events through the local adapter); touch the DOM or storage; log.

function checkType(fn, type) {
  if (typeof type !== 'string' || type === '') throw new TypeError(`${fn}: type must be a non-empty string`);
}

function checkListener(fn, listener) {
  if (typeof listener !== 'function') throw new TypeError(`${fn}: listener must be a function`);
}

const throwFromTimer = (error) => { setTimeout(() => { throw error; }, 0); };

export function createBus({ onError = throwFromTimer } = {}) {
  if (typeof onError !== 'function') throw new TypeError('createBus: onError must be a function');
  const lists = new Map(); // type -> array of { fn, active }

  const report = (error) => {
    try { onError(error); } catch (second) { throwFromTimer(second); }
  };

  function add(fnName, type, listener, once) {
    checkType(fnName, type);
    checkListener(fnName, listener);
    const entry = { fn: listener, active: true, once };
    if (!lists.has(type)) lists.set(type, []);
    lists.get(type).push(entry);
    return function unsubscribe() {
      entry.active = false;
      const list = lists.get(type);
      if (!list) return;
      const at = list.indexOf(entry);
      if (at !== -1) list.splice(at, 1);
      if (list.length === 0) lists.delete(type);
    };
  }

  function on(type, listener) { return add('bus.on', type, listener, false); }
  function once(type, listener) { return add('bus.once', type, listener, true); }

  function emit(type, detail) {
    checkType('bus.emit', type);
    const list = lists.get(type);
    if (!list) return;
    for (const entry of list.slice()) {
      if (!entry.active) continue;
      if (entry.once) {
        entry.active = false;
        const live = lists.get(type);
        if (live) {
          const at = live.indexOf(entry);
          if (at !== -1) live.splice(at, 1);
          if (live.length === 0) lists.delete(type);
        }
      }
      try { entry.fn(detail); } catch (error) { report(error); }
    }
  }

  function listenerCount(type) {
    checkType('bus.listenerCount', type);
    return lists.has(type) ? lists.get(type).length : 0;
  }

  return Object.freeze({ on, once, emit, listenerCount });
}
