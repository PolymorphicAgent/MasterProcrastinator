// tests/helpers/fake-storage.js (v1.2.1, item 7): a fake of the browser's Web Storage for several tabs of one origin.
// It is a fake of the BROWSER API, not of src/core/adapters.js: the unit tests inject its `storage` and `events`
// into the real adapter (`createLocalAdapter({ storage, events })`), so the adapter's own code runs in Node.
//
//   const origin = createFakeOrigin({ initial: { 'hw.tasks': '[]' }, quotaChars: 5000, delivery: 'task' });
//   const a = origin.tab('A');             // { label, storage, events }: one tab; a second origin.tab('B') is another
//   a.storage.setItem('k', 'v');           // B's `events` gets a 'storage' event (never A's own)
//
// What it follows (Web Storage): keys and values go through String(); setItem of the value already stored and
// removeItem of an absent key change nothing and send no event (so does clear() of an empty storage); the size is the
// sum of key.length + value.length over every key (UTF-16 code units) and a setItem that would make it exceed
// `quotaChars` throws a DOMException named QuotaExceededError and changes nothing; key(i) follows insertion order.
//
// Rules of this fake that the brief leaves open:
//   - failWrites(predicate) applies to every setItem call, before the "value already stored" shortcut, so a test that
//     says "this write fails" gets the failure; origin.write and origin.clear (a tab outside the test) are never
//     refused by the quota or by failWrites.
//   - pending() counts the events held by the 'hold' delivery (not the ones a 'task' timer has scheduled).
//   - A tab only receives the events of changes made while it exists.
// It never touches a real Storage, the DOM, or the clock but through the global setTimeout (looked up at call time, so
// mock.timers drives it).

function quotaError() {
  return new DOMException('The quota has been exceeded.', 'QuotaExceededError');
}

function needArgs(name, args, count) {
  if (args.length < count) {
    throw new TypeError(`Storage.${name}: ${count} argument${count === 1 ? '' : 's'} required, but only ${args.length} present.`);
  }
}

export function createFakeOrigin({ initial = {}, quotaChars = Infinity, delivery = 'task' } = {}) {
  const map = new Map();
  for (const [k, v] of Object.entries(initial)) map.set(String(k), String(v));
  const tabs = [];
  const held = [];
  const log = [];
  let failPredicate = null;
  let mode = delivery;

  function checkDelivery(value) {
    if (value !== 'task' && value !== 'hold') throw new TypeError("delivery must be 'task' or 'hold'");
    return value;
  }
  checkDelivery(mode);

  function sizeOf() {
    let n = 0;
    for (const [k, v] of map) n += k.length + v.length;
    return n;
  }

  function makeEvent(tab, key, oldValue, newValue) {
    const e = new Event('storage');
    Object.defineProperties(e, {
      key: { value: key, enumerable: true },
      oldValue: { value: oldValue, enumerable: true },
      newValue: { value: newValue, enumerable: true },
      storageArea: { value: tab.storage, enumerable: true },
    });
    return e;
  }

  // One change: an event for every tab but the writer (the tabs that exist now), then delivery by the current mode.
  function broadcast(writer, key, oldValue, newValue) {
    const events = [];
    for (const tab of tabs) {
      if (tab === writer) continue;
      events.push({ tab, event: makeEvent(tab, key, oldValue, newValue) });
    }
    if (events.length === 0) return;
    const dispatchAll = () => {
      for (const { tab, event } of events) tab.events.dispatchEvent(event);
    };
    if (mode === 'hold') {
      for (const item of events) held.push(item);
    } else {
      setTimeout(dispatchAll, 0);
    }
  }

  function applySet(writer, key, value) {
    const oldValue = map.has(key) ? map.get(key) : null;
    map.set(key, value);
    log.push({ tab: writer ? writer.label : null, op: 'set', key, value });
    broadcast(writer, key, oldValue, value);
  }

  function applyRemove(writer, key) {
    const oldValue = map.get(key);
    map.delete(key);
    log.push({ tab: writer ? writer.label : null, op: 'remove', key, value: null });
    broadcast(writer, key, oldValue, null);
  }

  function applyClear(writer) {
    map.clear();
    log.push({ tab: writer ? writer.label : null, op: 'clear', key: null, value: null });
    broadcast(writer, null, null, null);
  }

  function makeStorage(getTab) {
    const storage = {
      get length() {
        return map.size;
      },
      key(...args) {
        needArgs('key', args, 1);
        const i = Number(args[0]) >>> 0;
        return i < map.size ? [...map.keys()][i] : null;
      },
      getItem(...args) {
        needArgs('getItem', args, 1);
        const key = String(args[0]);
        return map.has(key) ? map.get(key) : null;
      },
      setItem(...args) {
        needArgs('setItem', args, 2);
        const key = String(args[0]);
        const value = String(args[1]);
        const had = map.has(key);
        const oldValue = had ? map.get(key) : null;
        const tab = getTab();
        if (failPredicate && failPredicate({ tab: tab.label, key, value, oldValue })) throw quotaError();
        if (had && oldValue === value) return;
        const next = sizeOf() - (had ? key.length + oldValue.length : 0) + key.length + value.length;
        if (next > quotaChars) throw quotaError();
        applySet(tab, key, value);
      },
      removeItem(...args) {
        needArgs('removeItem', args, 1);
        const key = String(args[0]);
        if (!map.has(key)) return;
        applyRemove(getTab(), key);
      },
      clear() {
        if (map.size === 0) return;
        applyClear(getTab());
      },
    };
    return storage;
  }

  const origin = {
    map,
    log,
    get delivery() {
      return mode;
    },
    set delivery(value) {
      mode = checkDelivery(value);
    },
    tab(label) {
      const name = String(label);
      const existing = tabs.find((t) => t.label === name);
      if (existing) return existing;
      const tab = { label: name, events: new EventTarget() };
      tab.storage = makeStorage(() => tab);
      tabs.push(tab);
      return tab;
    },
    // A write by a writer outside the test's adapters (an old classic tab): events to every tab. null removes.
    write(key, value) {
      const k = String(key);
      if (value === null) {
        if (map.has(k)) applyRemove(null, k);
        return;
      }
      const v = String(value);
      if (map.has(k) && map.get(k) === v) return;
      applySet(null, k, v);
    },
    clear() {
      if (map.size === 0) return;
      applyClear(null);
    },
    // Hand over every held event, in order, synchronously.
    release() {
      const items = held.splice(0, held.length);
      for (const { tab, event } of items) tab.events.dispatchEvent(event);
    },
    pending() {
      return held.length;
    },
    // While set, a setItem for which predicate({ tab, key, value, oldValue }) is true throws QuotaExceededError.
    failWrites(predicate) {
      if (predicate !== null && typeof predicate !== 'function') throw new TypeError('failWrites takes a function or null');
      failPredicate = predicate;
    },
  };
  return origin;
}
