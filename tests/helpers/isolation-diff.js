// The comparison behind the isolation fixture (tests/helpers/isolation.js, v1.3.1, roadmap section 4.10 "Enforced isolation") and behind the
// switch-over's S1, S2 and S9 (v1.3.9). Pure: no Playwright, no DOM, so a unit test loads it (tests/unit/isolation-diff.test.js).
//
// A snapshot is what `snapshot(page)` of tests/helpers/snapshot.js reads from the app's origin, as plain data:
//   {
//     local:     [[key, value], ...]                  every localStorage entry, sorted by key
//     databases: [name, ...]                          the names indexedDB.databases() lists, but mpPreview, sorted
//     db:        null | {                             `masterProcrastinator`, or null when the origin has none
//                  version: number,
//                  stores:  [name, ...],              sorted
//                  records: [{ store, id, data }, ...]  every record of every store, sorted by store and id; `data` holds the record's
//                                                     fields as JSON-able values with each Blob replaced by { size, type, sha256 }
//                }
//     preview:   null | { version, stores, records }  (v1.3.9) `mpPreview` in the same shape (a `kv` record's id is its `key`); a snapshot
//                                                     without the member is read as null, so one that never looked (isolation.js) compares equal
//   }
//
// `isolationDiff(before, after)` gives one string per difference, in a fixed order. A line names the key, the record id, the database or the
// field, and NEVER a value (a test plants 'SECRET' and checks it never appears). `masterProcrastinator`'s lines come first, then `mpPreview`'s.

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function sameJSON(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Names of the fields that differ between two records' data, a Blob's own parts named as `blob.size`. */
function changedFields(a, b) {
  const names = new Set([...Object.keys(isObj(a) ? a : {}), ...Object.keys(isObj(b) ? b : {})]);
  const out = [];
  for (const name of [...names].sort()) {
    const x = isObj(a) ? a[name] : undefined;
    const y = isObj(b) ? b[name] : undefined;
    if (sameJSON(x, y)) continue;
    if (isObj(x) && isObj(y)) {
      const inner = changedFields(x, y).map((f) => `${name}.${f}`);
      if (inner.length > 0) {
        out.push(...inner);
        continue;
      }
    }
    out.push(name);
  }
  return out;
}

const recordKey = (r) => `${r.store}/${String(r.id)}`;

/** The differences between two snapshots, as an array of strings (empty: identical). */
export function isolationDiff(before, after) {
  const out = [];

  const localBefore = new Map(before.local);
  const localAfter = new Map(after.local);
  for (const key of [...new Set([...localBefore.keys(), ...localAfter.keys()])].sort()) {
    if (!localAfter.has(key)) out.push(`localStorage key removed: ${key}`);
    else if (!localBefore.has(key)) out.push(`localStorage key added: ${key}`);
    else if (localBefore.get(key) !== localAfter.get(key)) out.push(`localStorage key changed: ${key}`);
  }

  const namesBefore = new Set(before.databases);
  const namesAfter = new Set(after.databases);
  for (const name of [...new Set([...namesBefore, ...namesAfter])].sort()) {
    if (name === 'masterProcrastinator') continue; // its own lines below
    if (!namesAfter.has(name)) out.push(`database removed: ${name}`);
    else if (!namesBefore.has(name)) out.push(`database added: ${name}`);
  }

  out.push(...dbLines('masterProcrastinator', before.db, after.db));
  // v1.3.9: `preview` is `mpPreview`'s dump in the same shape; a snapshot with no such member counts as "the origin has none".
  out.push(...dbLines('mpPreview', before.preview ?? null, after.preview ?? null));
  return out;
}

/** The lines of one database's dump (`null`: the origin has none); `name` leads each line, and the wording of the first release is kept. */
function dbLines(name, a, b) {
  const out = [];
  if (a === null && b === null) return out;
  if (a === null) return [`database ${name} created`];
  if (b === null) return [`database ${name} deleted`];
  if (a.version !== b.version) out.push(`database ${name} version changed`);
  const storesBefore = new Set(a.stores);
  const storesAfter = new Set(b.stores);
  for (const store of [...new Set([...storesBefore, ...storesAfter])].sort()) {
    if (!storesAfter.has(store)) out.push(`${name} store removed: ${store}`);
    else if (!storesBefore.has(store)) out.push(`${name} store added: ${store}`);
  }
  const recordsBefore = new Map(a.records.map((r) => [recordKey(r), r]));
  const recordsAfter = new Map(b.records.map((r) => [recordKey(r), r]));
  for (const key of [...new Set([...recordsBefore.keys(), ...recordsAfter.keys()])].sort()) {
    if (!recordsAfter.has(key)) out.push(`${name} record removed: ${key}`);
    else if (!recordsBefore.has(key)) out.push(`${name} record added: ${key}`);
    else {
      const fields = changedFields(recordsBefore.get(key).data, recordsAfter.get(key).data);
      if (fields.length > 0) out.push(`${name} record changed: ${key} (${fields.join(', ')})`);
    }
  }
  return out;
}
