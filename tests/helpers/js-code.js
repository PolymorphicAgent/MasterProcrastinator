// Reading classic's own source in unit tests (v1.1.4).
//
// stripComments(src): the source with every comment blanked (a block comment keeps its line breaks, a line comment ends at its break),
// and everything else as it was: string literals, template text and regular expressions stay, so a test can look for a key or a path
// that the code writes. It is the scanner of tests/unit/store-settle.test.js (which blanks the strings too) with the strings kept;
// it knows the same things: a quote inside a regular expression, a `${ }` inside a template, and a `/` that is a division.

/** @param {string} src */
export function stripComments(src) {
  let out = '';
  let state = 'code'; // code | line | block | single | double | template | regex
  let inClass = false; // inside [...] of a regular expression
  const braces = []; // an open `${` of a template: the depth of its braces
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (state === 'line') { if (c === '\n') { state = 'code'; out += c; } else out += ' '; continue; }
    if (state === 'block') { if (c === '*' && n === '/') { state = 'code'; out += '  '; i++; } else out += c === '\n' ? c : ' '; continue; }
    if (state === 'single' || state === 'double') {
      if (c === '\\') { out += c + (n ?? ''); i++; continue; }
      if ((state === 'single' && c === "'") || (state === 'double' && c === '"')) state = 'code';
      out += c;
      continue;
    }
    if (state === 'regex') {
      if (c === '\\') { out += c + (n ?? ''); i++; continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) state = 'code';
      out += c;
      continue;
    }
    if (state === 'template') {
      if (c === '\\') { out += c + (n ?? ''); i++; continue; }
      if (c === '`') { state = 'code'; out += c; continue; }
      if (c === '$' && n === '{') { braces.push(depth); depth = 0; state = 'code'; out += '${'; i++; continue; }
      out += c;
      continue;
    }
    if (c === '/' && n === '/') { state = 'line'; out += '  '; i++; continue; }
    if (c === '/' && n === '*') { state = 'block'; out += '  '; i++; continue; }
    if (c === "'") { state = 'single'; out += c; continue; }
    if (c === '"') { state = 'double'; out += c; continue; }
    // a slash after one of these (or at the start) opens a regular expression, not a division
    if (c === '/' && /(^|[(,=:[!&|?{};+*%<>~-]|\breturn|\btypeof)$/.test(out.trimEnd().slice(-8))) { state = 'regex'; inClass = false; out += c; continue; }
    if (c === '`') { state = 'template'; out += c; continue; }
    if (c === '{') depth++;
    if (c === '}') {
      if (braces.length && depth === 0) { depth = braces.pop(); state = 'template'; out += c; continue; }
      depth--;
    }
    out += c;
  }
  if (state !== 'code' && state !== 'line') throw new Error('stripComments ended inside a string, a template or a block comment');
  return out;
}
