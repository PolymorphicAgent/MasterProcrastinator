// The styled select of the new app (roadmap section 7 v1.3.2, O22; the brief's item 16): a native `<select>` with the class `mp-select`.
// The look is styles/forms.css's (appearance none and a drawn chevron, for every select of the new app); the native control keeps the keyboard,
// the screen readers and the phones' own pickers. Every label is put in with `textContent` or as an attribute value, never parsed as HTML.
//
//   const el = createSelect(document, { options: [{ value, label, disabled }], value, label | labelledBy, onChange, id });
//
// Exactly one of `label` (set as aria-label) or `labelledBy` (an id of the page, set as aria-labelledby) names it: an unnamed combobox fails
// WCAG 4.1.2. A caller's `<label for>` passes the label's id as `labelledBy`.

/** A named, styled `<select>` for `doc`; see the header. */
export function createSelect(doc, options = {}) {
  if (doc === null || typeof doc !== 'object' || doc.defaultView === null || typeof doc.defaultView !== 'object' || doc.defaultView === undefined) {
    throw new TypeError('createSelect: doc must be a document');
  }
  if (options === null || typeof options !== 'object') throw new TypeError('createSelect: options must be an object');
  const { options: list, value, label, labelledBy, onChange, id } = options;
  if (!Array.isArray(list) || list.length === 0) throw new TypeError('createSelect: options must be a non-empty array');
  const seen = new Set();
  list.forEach((o, i) => {
    if (o === null || typeof o !== 'object') throw new TypeError(`createSelect: options[${i}] must be an object`);
    if (typeof o.value !== 'string') throw new TypeError(`createSelect: options[${i}].value must be a string`);
    if (typeof o.label !== 'string') throw new TypeError(`createSelect: options[${i}].label must be a string`);
    if (o.disabled !== undefined && typeof o.disabled !== 'boolean') throw new TypeError(`createSelect: options[${i}].disabled must be a boolean`);
    if (seen.has(o.value)) throw new TypeError(`createSelect: options[${i}].value must be unique`);
    seen.add(o.value);
  });
  if (value !== undefined && (typeof value !== 'string' || !seen.has(value))) throw new TypeError('createSelect: value must be the value of one of the options');
  const named = (x) => x !== undefined;
  if (named(label) === named(labelledBy)) throw new TypeError('createSelect: exactly one of label or labelledBy is required');
  if (named(label) && (typeof label !== 'string' || label === '')) throw new TypeError('createSelect: label must be a non-empty string');
  if (named(labelledBy) && (typeof labelledBy !== 'string' || labelledBy === '')) throw new TypeError('createSelect: labelledBy must be a non-empty string');
  if (id !== undefined && typeof id !== 'string') throw new TypeError('createSelect: id must be a string');
  if (onChange !== undefined && typeof onChange !== 'function') throw new TypeError('createSelect: onChange must be a function');
  if (named(labelledBy) && doc.getElementById(labelledBy) === null) throw new TypeError('createSelect: labelledBy names no element of the page');

  // From here on the DOM is used.
  const select = doc.createElement('select');
  select.className = 'mp-select';
  if (id !== undefined) select.id = id;
  if (named(label)) select.setAttribute('aria-label', label);
  else select.setAttribute('aria-labelledby', labelledBy);
  for (const o of list) {
    const opt = doc.createElement('option');
    opt.value = o.value;
    opt.textContent = o.label;
    if (o.disabled === true) opt.disabled = true;
    select.append(opt);
  }
  select.value = value ?? list[0].value;
  if (onChange !== undefined) select.addEventListener('change', () => onChange(select.value));
  return select;
}
