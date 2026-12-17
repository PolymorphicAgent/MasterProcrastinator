// The comparison behind the isolation fixture (tests/helpers/isolation.js, v1.3.1, roadmap section 4.10 "Enforced isolation"). Pure: no
// Playwright, no DOM, so a unit test loads it (tests/unit/isolation-diff.test.js).
//
// A snapshot is what `snapshotInPage` of isolation.js reads from the app's origin, as plain data:
//   {
//     local:     [[key, value], ...]                  every localStorage entry, sorted by key
//     databases: [name, ...]                          the names indexedDB.databases() lists, but mpPreview, sorted
//     db:        null | {                             `masterProcrastinator`, or null when the origin has none
//                  version: number,
//                  stores:  [name, ...],              sorted
//                  records: [{ store, id, data }, ...]  every record of every store, sorted by store and id; `data` holds the record's
//                                                     fields as JSON-able values with each Blob replaced by { size, type, sha256 }
//                }
//   }
//
// `isolationDiff(before, after)` gives one string per difference, in a fixed order. A line names the key, the record id, the database or the
// field, and NEVER a value (a test plants 'SECRET' and checks it never appears).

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

  const a = before.db;
  const b = after.db;
  if (a === null && b === null) return out;
  if (a === null) {
    out.push('database masterProcrastinator created');
    return out;
  }
  if (b === null) {
    out.push('database masterProcrastinator deleted');
    return out;
  }
  if (a.version !== b.version) out.push('database masterProcrastinator version changed');
  const storesBefore = new Set(a.stores);
  const storesAfter = new Set(b.stores);
  for (const name of [...new Set([...storesBefore, ...storesAfter])].sort()) {
    if (!storesAfter.has(name)) out.push(`masterProcrastinator store removed: ${name}`);
    else if (!storesBefore.has(name)) out.push(`masterProcrastinator store added: ${name}`);
  }
  const recordsBefore = new Map(a.records.map((r) => [recordKey(r), r]));
  const recordsAfter = new Map(b.records.map((r) => [recordKey(r), r]));
  for (const key of [...new Set([...recordsBefore.keys(), ...recordsAfter.keys()])].sort()) {
    if (!recordsAfter.has(key)) out.push(`masterProcrastinator record removed: ${key}`);
    else if (!recordsBefore.has(key)) out.push(`masterProcrastinator record added: ${key}`);
    else {
      const fields = changedFields(recordsBefore.get(key).data, recordsAfter.get(key).data);
      if (fields.length > 0) out.push(`masterProcrastinator record changed: ${key} (${fields.join(', ')})`);
    }
  }
  return out;
}
