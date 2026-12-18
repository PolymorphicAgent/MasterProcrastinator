// Cuts one function out of a classic source file, so a test can run classic's own code as the oracle of a port (v1.3.4: the particle field's
// `animate` and `repelParticles`). Read the path from paths.js (`classicPath('js', 'particles.js')`), never a literal root path: the switch-over
// points CLASSIC_DIR at v1/ and deletes the root js/.
//
// `classicFunctionSource(file, name)` is the text of `function <name>(` through its matching closing brace. It counts braces without a parser, so it
// refuses what would fool the count: a brace inside a string, a template or a comment in the function (a plain error naming the function), and a
// name that is missing or appears twice. A regular expression literal is not handled: classic's functions that this is used on have none.

import fs from 'node:fs';

/** The source of `function <name>(...) { ... }` in the file at `file`. */
export function classicFunctionSource(file, name) {
  const text = fs.readFileSync(file, 'utf8');
  return functionSourceOf(text, name);
}

/** The same over a string (the planted cases of the helper's own test). */
export function functionSourceOf(text, name) {
  if (typeof name !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(name)) throw new TypeError('functionSourceOf: name must be an identifier');
  const head = new RegExp(`(^|[^\\w$.])function\\s+${name}\\s*\\(`, 'g');
  const starts = [...text.matchAll(head)].map((m) => m.index + m[1].length);
  if (starts.length !== 1) throw new Error(`classicFunctionSource: expected exactly one function ${name}, found ${starts.length}`);
  const start = starts[0];

  // The body opens at the first `{` after the parameter list's closing parenthesis.
  let i = text.indexOf('(', start);
  let parens = 0;
  for (; i < text.length; i++) {
    if (text[i] === '(') parens++;
    else if (text[i] === ')' && --parens === 0) break;
  }
  const open = text.indexOf('{', i);
  if (i >= text.length || open < 0) throw new Error(`classicFunctionSource: no body for function ${name}`);

  let depth = 0;
  for (let k = open; k < text.length; k++) {
    const c = text[k];
    if (c === '{') {
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0) return text.slice(start, k + 1);
    } else if (c === '"' || c === "'" || c === '`') {
      const end = endOfString(text, k, name);
      k = end;
    } else if (c === '/' && text[k + 1] === '/') {
      const end = text.indexOf('\n', k);
      refuseBraces(text.slice(k, end < 0 ? text.length : end), name, 'comment');
      k = end < 0 ? text.length : end;
    } else if (c === '/' && text[k + 1] === '*') {
      const end = text.indexOf('*/', k + 2);
      if (end < 0) throw new Error(`classicFunctionSource: an unclosed comment in function ${name}`);
      refuseBraces(text.slice(k, end + 2), name, 'comment');
      k = end + 1;
    }
  }
  throw new Error(`classicFunctionSource: function ${name} is not closed`);
}

function refuseBraces(part, name, what) {
  if (/[{}]/.test(part)) throw new Error(`classicFunctionSource: a brace in a ${what} of function ${name}`);
}

/** The index of the quote that closes the string or template opened at `k`; a brace inside it is refused. */
function endOfString(text, k, name) {
  const quote = text[k];
  for (let j = k + 1; j < text.length; j++) {
    if (text[j] === '\\') {
      j++;
    } else if (text[j] === quote) {
      refuseBraces(text.slice(k, j + 1), name, 'string');
      return j;
    }
  }
  throw new Error(`classicFunctionSource: an unclosed string in function ${name}`);
}
