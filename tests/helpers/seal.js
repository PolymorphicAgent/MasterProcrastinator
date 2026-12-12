// The hw.tasks seal as the tests compute it: "<length>:<8 hex>", 32-bit FNV-1a over the UTF-16 code units of the exact
// string (roadmap §4.1 item 2; vectors in tests/fixtures/seal-vectors.json). This is deliberately a second implementation,
// separate from js/store.js, so that a test of the app compares it with an independent one; tests/unit/store.test.js
// checks both against the vectors file.

export function sealOf(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${text.length}:${h.toString(16).padStart(8, '0')}`;
}

/** The two stored strings of a sealed list (an array, or an exact string): { 'hw.tasks', 'hw.tasksSeal' }. */
export function sealedLocal(list) {
  const raw = typeof list === 'string' ? list : JSON.stringify(list);
  return { 'hw.tasks': raw, 'hw.tasksSeal': sealOf(raw) };
}
