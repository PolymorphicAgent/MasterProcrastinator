// The feedback report and the error log (src/net/feedback.js; the v1.9.0 brief's items 1 and 2). The report is judged by Folio's own rules
// (tests/helpers/folio-validate.js). The messages of TEMPLATES are what Chromium, Firefox and WebKit really wrote in the planner's probes, where a stored
// value stood at {V} ({v}: as the engine lower-cased it; {ab}: the long tail of a long value).
//
// Mutations this file must fail on (v1.9.0; shown once in a scratch copy, never committed; the progress Log counts them): any one known form loosened,
// the app's own form without the frame check, `[code]` only for a run with a digit in it, a field left out of the text, a stack that keeps its
// message, a frame of another origin kept, ` [as ...]` kept, the cut splitting a surrogate pair, the harmless errors noted, the ring not bounded.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { patchItem } from '../../src/core/schema.js';
import { LIMITS, createErrorLog, detailsOf, emailOk, reportName, reportOf, shownText, textOf, watchErrors } from '../../src/net/feedback.js';
import { CREATED_NOT_SAVED, SEARCH_NOT_SAVED } from '../../src/ui/sort.js';
import { validate } from '../helpers/folio-validate.js';
import { REPO_ROOT } from '../helpers/paths.js';

const ENGINES = ['chromium', 'firefox', 'webkit'];
const O = 'http://127.0.0.1:4000';
const LEFT_OUT = 'message left out';
const NOT_AN_ERROR = 'A value that is not an error was thrown';

/** A log's one entry after one note (undefined when nothing was noted). */
function noteOne(input, origin = O) {
  const log = createErrorLog({ origin });
  log.note(input);
  return log.list()[0];
}

/** A stack of the app's own functions, as the engine writes one: V8 puts the message first. */
function stackOf(engine, name, message) {
  return engine === 'chromium'
    ? `${name}: ${message}\n    at patchItem (${O}/src/core/schema.js:461:49)\n    at createShell (${O}/src/ui/shell.js:24:48)`
    : `patchItem@${O}/src/core/schema.js:461:49\ncreateShell@${O}/src/ui/shell.js:24:61\n`;
}

/** The message the log keeps of an error of `name` and `message` with the app's frames. */
const kept = (engine, name, message) => noteOne({ error: { name, message, stack: stackOf(engine, name, message) } }).msg;

// ---------- The messages of the probes ----------

const TEMPLATES = {
  chromium: [
    ['SyntaxError', 'Unexpected token \'x\', ..."um","due":x}]" is not valid JSON'], ['SyntaxError', 'Unexpected token \'B\', "{V}" is not valid JSON'],
    ['SyntaxError', "Expected ',' or '}' after property value in JSON at position 39 (line 1 column 40)"], ['TypeError', "Cannot read properties of undefined (reading 'map')"],
    ['TypeError', "Cannot read properties of undefined (reading 'bar')"], ['TypeError', "Failed to construct 'URL': Invalid URL"],
    ['SyntaxError', "Failed to execute 'querySelector' on 'Document': '{V}!' is not a valid selector."], ['TypeError', 'list: id must be a string'], ['RangeError', 'x'],
    ['SyntaxError', 'Unexpected token \'<\', "<!DOCTYPE "... is not valid JSON'],
    ['NotFoundError', "Failed to execute 'transaction' on 'IDBDatabase': One of the specified object stores was not found."],
    ['InvalidCharacterError', "Failed to execute 'setAttribute' on 'Element': '{V}!' is not a valid attribute name."], ['TypeError', "Cannot use 'in' operator to search for 'due' in {V}"],
    ['SyntaxError', 'Cannot convert {V} to a BigInt'], ['SyntaxError', 'Invalid regular expression: /({V}/: Unterminated group'], ['RangeError', 'Invalid time zone specified: {V}'],
    ['RangeError', 'Invalid language tag: {V}'], ['TypeError', 'o.a is not a function'], ['TypeError', 'o[V] is not a function'], ['TypeError', "Cannot read properties of undefined (reading '{V}')"],
    ['TypeError', "Cannot create property 'x' on string '{V}'"], ['TypeError', '{(intermediate value)} is not iterable'], ['TypeError', 'Iterator value {V} is not an entry object'],
    ['DataCloneError', "Failed to execute 'structuredClone' on 'Window': () => 1 could not be cloned."], ['RangeError', 'Invalid time value'],
    ['TypeError', "Cannot delete property '{V}' of #<Object>"], ['TypeError', "Cannot assign to read only property '{V}' of object '#<Object>'"],
    ['TypeError', 'Cannot define property {V}, object is not extensible'], ['TypeError', "Failed to execute 'open' on 'IDBFactory': Value is outside the 'unsigned long long' value range."],
    ['InvalidCharacterError', "Failed to execute 'atob' on 'Window': The string to be decoded is not correctly encoded."],
    ['InvalidCharacterError', "Failed to execute 'createElement' on 'Document': The tag name provided ('{V} x') is not a valid name."],
    ['InvalidCharacterError', "Failed to execute 'add' on 'DOMTokenList': The token provided ('{V} x') contains HTML space characters, which are not valid in tokens."],
    ['TypeError', "Failed to construct 'Headers': Invalid name"], ['TypeError', "Failed to construct 'Headers': Invalid value"],
    ['RangeError', 'The normalization form should be one of NFC, NFD, NFKC, NFKD.'], ['TypeError', "Right-hand side of 'instanceof' is not an object"],
    ['TypeError', 'Object prototype may only be an Object or null: {V}'], ['TypeError', 'Reflect.ownKeys called on non-object'], ['TypeError', 'Invalid value used as weak map key'],
    ['TypeError', 'Illegal invocation'], ['TypeError', "Failed to execute 'appendChild' on 'Node': parameter 1 is not of type 'Node'."], ['Error', 'topic {V} refused'],
    ['TypeError', "Cannot use 'in' operator to search for 'x' in {V}"], ['TypeError', "Cannot use 'in' operator to search for 'x' in Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-xyz"],
    ['TypeError', "Failed to execute 'animate' on 'Element': '{V}' is not a valid value for easing"], ['SyntaxError', 'Unexpected token \'B\', "Buy insuli"... is not valid JSON'],
    ['InvalidCharacterError', "Failed to execute 'setAttribute' on 'Element': '{V} x' is not a valid attribute name."], ['RangeError', 'Invalid currency code : {V}'],
    ['TypeError', "Cannot use 'in' operator to search for 'id' in {V}"], ['TypeError', 'string "{V}" is not a function'], ['TypeError', "Cannot create property 'foo' on string '{V}'"],
    ['TypeError', 'Spread syntax requires ...iterable[Symbol.iterator] to be a function'], ['TypeError', 'V is not a function'], ['TypeError', 'Promise resolver {V} is not a function'],
    ['TypeError', 'The comparison function must be either a function or undefined: {V}'], ['TypeError', 'Invalid value used in weak set'],
    ['InvalidCharacterError', "Failed to execute 'createElement' on 'Document': The tag name provided ('Buy i ') is not a valid name."],
    ['TypeError', "Failed to execute 'append' on 'Headers': Invalid name"], ['TypeError', "Failed to execute 'set' on 'Headers': Invalid name"],
    ['SyntaxError', "Failed to execute 'setRequestHeader' on 'XMLHttpRequest': '{V} x' is not a valid HTTP header field name."],
    ['SyntaxError', "Failed to execute 'open' on 'XMLHttpRequest': '{V} x' is not a valid HTTP method."], ['TypeError', "Failed to construct 'Request': '{V} x' is not a valid HTTP method."],
    ['TypeError', "Failed to execute 'fetch' on 'Window': '{V} x' is not a valid HTTP method."],
    ['SyntaxError', "Failed to execute 'registerProperty' on 'CSS': Custom property names must start with '--'."], ['Error', 'Reminder: {V}'],
    ['TypeError', "Failed to construct 'KeyframeEffect': '{V}' is not a valid value for easing"],
    ['SyntaxError', "Failed to construct 'KeyframeEffect': {V} is a syntactically invalid pseudo-element"],
    ['NotSupportedError', "Failed to execute 'createEvent' on 'Document': The provided event type ('{V}') is invalid."],
    ['SyntaxError', 'Failed to execute \'define\' on \'CustomElementRegistry\': "{V}" is not a valid custom element name'],
    ['SyntaxError', "Failed to execute 'insertAdjacentHTML' on 'Element': The value provided ('{V}') is not one of 'beforeBegin', 'afterBegin', 'beforeEnd', or 'afterEnd'."],
    ['NotSupportedError', "Failed to construct 'MediaRecorder': Failed to initialize native MediaRecorder the type provided ({V}) is not supported."],
    ['SyntaxError', "Failed to construct 'WebSocket': The subprotocol '{V} x' is invalid."],
    ['InvalidCharacterError', "Failed to execute 'createElementNS' on 'Document': The qualified name provided ('{V} x') contains the invalid character ' '."],
    ['SyntaxError', "Failed to execute 'insertRule' on 'CSSStyleSheet': Failed to parse the rule '{V}'."],
    ['TypeError', "Failed to execute 'parse' on 'CSSStyleValue': The value provided ('{V}') could not be parsed as a 'width'."],
    ['InvalidCharacterError', "Failed to execute 'createDocumentType' on 'DOMImplementation': The provided doctype name ('{V} x') contains an invalid character."],
    ['NotSupportedError', "Failed to execute 'request' on 'LockManager': Names cannot start with '-'."], ['SyntaxError', "Could not resolve '{V}' as a font."],
    ['TypeError', "Cannot read properties of null (reading 'x')"], ['Error', '{V}'], ['TypeError', "Cannot read properties of undefined (reading 'x')"],
    ['TypeError', "Cannot set properties of undefined (setting '{V}')"], ['TypeError', "Cannot set properties of null (setting '{V}')"],
    ['ReferenceError', "Cannot access 'later' before initialization"], ['TypeError', 'Assignment to constant variable.'], ['RangeError', 'Maximum call stack size exceeded'],
    ['ReferenceError', 'undefinedThing is not defined'], ['TypeError', 'o.updateItems is not a function'], ['TypeError', 'Failed to fetch'], ['TypeError', 'x is not a constructor'],
    ['TypeError', '5 is not iterable'], ['TypeError', "Cannot destructure property 'a' of 'null' as it is null."], ['SyntaxError', 'Unexpected token \'i\', "insulin: B"... is not valid JSON'],
    ['SyntaxError', "Failed to execute 'querySelector' on 'Document': '{V} {ab}' is not a valid selector."],
    ['InvalidCharacterError', "Failed to execute 'createElement' on 'Document': The tag name provided ('insul ') is not a valid name."],
    ['SyntaxError', 'Unexpected token \'x\', ..."in","due":x}]" is not valid JSON'], ['SyntaxError', 'Unexpected token \'I\', "{V}" is not valid JSON'],
    ['SyntaxError', 'Unexpected token \'I\', "{V} a "... is not valid JSON'],
    ['InvalidCharacterError', "Failed to execute 'createElement' on 'Document': The tag name provided ('Insul ') is not a valid name."],
    ['SyntaxError', 'Unexpected token \'x\', ..."pi","due":x}]" is not valid JSON'], ['SyntaxError', 'Unexpected token \'m\', "{V}" is not valid JSON'],
    ['SyntaxError', 'Unexpected token \'m\', "mumsremind"... is not valid JSON'],
    ['InvalidCharacterError', "Failed to execute 'createElement' on 'Document': The tag name provided ('mumsr ') is not a valid name."],
    ['SyntaxError', 'Unexpected token \'x\', ..."bc","due":x}]" is not valid JSON'], ['SyntaxError', 'Unexpected token \'p\', "petersremi"... is not valid JSON'],
    ['InvalidCharacterError', "Failed to execute 'createElement' on 'Document': The tag name provided ('peter ') is not a valid name."],
    ['SyntaxError', 'Unexpected token \'x\', ..."rt","due":x}]" is not valid JSON'],
  ],
  firefox: [
    ['SyntaxError', 'JSON.parse: unexpected character at line 1 column 39 of the JSON data'],
    ['SyntaxError', 'JSON.parse: end of data after property value in object at line 1 column 40 of the JSON data'], ['TypeError', 'can\'t access property "map", o.items is undefined'],
    ['TypeError', 'can\'t access property "bar", V.foo is undefined'], ['TypeError', 'URL constructor: {V} is not a valid URL.'],
    ['SyntaxError', "Document.querySelector: '{V}!' is not a valid selector"], ['TypeError', 'list: id must be a string'], ['RangeError', 'x'],
    ['NotFoundError', "IDBDatabase.transaction: 'files' is not a known object store name"], ['InvalidCharacterError', 'Element.setAttribute: Invalid attribute name'],
    ['TypeError', 'cannot use \'in\' operator to search for "due" in "Buy insulin for ..."'], ['SyntaxError', 'invalid BigInt syntax'], ['SyntaxError', 'unterminated parenthetical'],
    ['RangeError', 'invalid time zone: {V}'], ['RangeError', 'invalid language tag: "{V}"'], ['TypeError', 'o.a is not a function'], ['TypeError', 'o[V] is not a function'],
    ['TypeError', 'can\'t access property "{V}", o is undefined'], ['TypeError', 'can\'t assign to property "x" on "{V}": not an object'], ['TypeError', "({'{V}':1}) is not iterable"],
    ['TypeError', 'iterable for Map should have array-like objects'], ['TypeError', 'URL constructor: {V} {ab} is not a valid URL.'], ['DataCloneError', 'Function object could not be cloned.'],
    ['RangeError', 'invalid date'], ['TypeError', 'property "{V}" is non-configurable and can\'t be deleted'], ['TypeError', '"{V}" is read-only'],
    ['TypeError', 'can\'t define property "{V}": Object is not extensible'], ['TypeError', 'IDBFactory.open: Argument 2 is out of range for unsigned long long.'],
    ['InvalidCharacterError', 'String contains an invalid character'], ['InvalidCharacterError', 'Document.createElement: Invalid element name'],
    ['InvalidCharacterError', 'DOMTokenList.add: The token can not contain whitespace.'], ['TypeError', 'Headers constructor: {v} x is an invalid header name.'],
    ['TypeError', 'Headers constructor: Bearer Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-xyz\n x is an invalid header value.'], ['RangeError', "form must be one of 'NFC', 'NFD', 'NFKC', or 'NFKD'"],
    ['TypeError', "invalid 'instanceof' operand V"], ['TypeError', 'Object.setPrototypeOf: expected an object or null, got string'],
    ['TypeError', '`target` argument of Reflect.ownKeys must be an object, got the string "{V}"'], ['TypeError', 'WeakMap key "{V}" must be an object or an unregistered symbol'],
    ['TypeError', "'append' called on an object that does not implement interface Element."], ['TypeError', 'Node.appendChild: Argument 1 is not an object.'], ['Error', 'topic {V} refused'],
    ['TypeError', 'cannot use \'in\' operator to search for "x" in "Buy insulin for ..."'], ['TypeError', 'cannot use \'in\' operator to search for "x" in "Ab3-Ab3-Ab3-Ab3-..."'],
    ['TypeError', "Invalid easing '{V}'."], ['RangeError', 'invalid currency code in NumberFormat(): {V}'], ['TypeError', 'cannot use \'in\' operator to search for "id" in "Buy insulin for ..."'],
    ['TypeError', 'V is not a function'], ['TypeError', 'V is not an object or null'], ['TypeError', 'can\'t assign to property "foo" on "{V}": not an object'],
    ['TypeError', '({a:"{V}"}) is not iterable'], ['TypeError', 'invalid Array.prototype.sort argument'], ['TypeError', 'WeakSet value "{V}" must be an object or an unregistered symbol'],
    ['TypeError', 'Headers.append: {v} x is an invalid header name.'], ['TypeError', 'Headers.set: {v} x is an invalid header name.'], ['SyntaxError', 'Invalid header name.'],
    ['SyntaxError', 'An invalid or illegal string was specified'], ['TypeError', 'Request constructor: Invalid request method {V} x.'], ['TypeError', 'Window.fetch: Invalid request method {V} x.'],
    ['SyntaxError', 'CSS.registerProperty: Invalid name'], ['Error', 'Reminder: {V}'], ['TypeError', "KeyframeEffect constructor: Invalid easing '{V}'."],
    ['SyntaxError', "KeyframeEffect constructor: '{V}' is a syntactically invalid pseudo-element."], ['NotSupportedError', 'Operation is not supported'],
    ['SyntaxError', "CustomElementRegistry.define: '{V}' is not a valid custom element name"], ['TypeError', "ClipboardItem constructor: Type '{V}' is not a valid type"],
    ['NotSupportedError', 'MediaRecorder constructor: {V} is not a valid media type'], ['ReferenceError', 'CSSStyleValue is not defined'],
    ['InvalidCharacterError', 'DOMImplementation.createDocumentType: Invalid doctype name'], ['NotSupportedError', 'LockManager.request: Names starting with `-` are reserved'],
    ['SyntaxError', 'FontFaceSet.load: Invalid font shorthand'], ['TypeError', 'can\'t access property "x" of null'], ['Error', '{V}'], ['TypeError', 'can\'t access property "x", o[V] is undefined'],
    ['TypeError', 'can\'t access property "{V}", o is null'], ['ReferenceError', "can't access lexical declaration 'later' before initialization"], ['TypeError', "invalid assignment to const 'c'"],
    ['InternalError', 'too much recursion'], ['ReferenceError', 'undefinedThing is not defined'], ['TypeError', 'o.updateItems is not a function'],
    ['TypeError', 'NetworkError when attempting to fetch resource.'], ['TypeError', 'x is not a constructor'], ['TypeError', '5 is not iterable'], ['TypeError', 'null has no properties'],
    ['TypeError', 'cannot use \'in\' operator to search for "due" in "insulin: Buy mil..."'], ['SyntaxError', "Document.querySelector: '{V} {ab}' is not a valid selector"],
    ['TypeError', 'cannot use \'in\' operator to search for "x" in "insulin: Buy mil..."'], ['TypeError', 'cannot use \'in\' operator to search for "id" in "insulin: Buy mil..."'],
    ['TypeError', 'cannot use \'in\' operator to search for "due" in "{V}"'], ['TypeError', '({{V}:1}) is not iterable'], ['TypeError', 'cannot use \'in\' operator to search for "x" in "{V}"'],
    ['TypeError', 'cannot use \'in\' operator to search for "id" in "{V}"'], ['TypeError', 'Headers constructor: {V} x is an invalid header name.'],
    ['TypeError', 'Headers.append: {V} x is an invalid header name.'], ['TypeError', 'Headers.set: {V} x is an invalid header name.'],
    ['TypeError', 'cannot use \'in\' operator to search for "due" in "petersreminderto..."'], ['TypeError', 'cannot use \'in\' operator to search for "x" in "petersreminderto..."'],
    ['TypeError', 'cannot use \'in\' operator to search for "id" in "petersreminderto..."'], ['TypeError', 'cannot use \'in\' operator to search for "due" in "mumsremindertopi..."'],
    ['TypeError', 'cannot use \'in\' operator to search for "x" in "mumsremindertopi..."'], ['TypeError', 'cannot use \'in\' operator to search for "id" in "mumsremindertopi..."'],
  ],
  webkit: [
    ['SyntaxError', 'JSON Parse error: Unexpected identifier "x"'], ['SyntaxError', 'JSON Parse error: Unexpected identifier "Buy"'], ['SyntaxError', "JSON Parse error: Expected '}'"],
    ['TypeError', "undefined is not an object (evaluating 'o.items.map')"], ['TypeError', "undefined is not an object (evaluating 'V.foo.bar')"], ['TypeError', '"{V}" cannot be parsed as a URL.'],
    ['SyntaxError', "'{V}!' is not a valid selector."], ['TypeError', 'list: id must be a string'], ['RangeError', 'x'], ['SyntaxError', 'The string did not match the expected pattern.'],
    ['NotFoundError', "Failed to execute 'transaction' on 'IDBDatabase': One of the specified object stores was not found."], ['InvalidCharacterError', "Invalid attribute name: '{V}!'"],
    ['TypeError', "V is not an Object. (evaluating ''due' in V')"], ['SyntaxError', 'Failed to parse String to BigInt'], ['SyntaxError', 'Invalid regular expression: missing )'],
    ['RangeError', 'invalid time zone: {V}'], ['RangeError', 'invalid language tag: {V}'], ['TypeError', 'o.a is not a function. (In \'o.a()\', \'o.a\' is "{V}")'],
    ['TypeError', "o[V] is not a function. (In 'o[V]()', 'o[V]' is undefined)"], ['TypeError', "undefined is not an object (evaluating 'o[V]')"],
    ['TypeError', 'Attempted to assign to readonly property.'], ['TypeError', '{} is not iterable'], ['TypeError', 'Type error'], ['TypeError', '"{V} {ab}" cannot be parsed as a URL.'],
    ['DataCloneError', 'The object can not be cloned.'], ['RangeError', 'Invalid Date'], ['TypeError', 'Unable to delete property.'],
    ['TypeError', 'Attempting to define property on object that is not extensible.'], ['TypeError', 'Value -1 is outside the range [0, 9007199254740991]'],
    ['InvalidCharacterError', 'The string contains invalid characters.'], ['TypeError', "Invalid header name: '{V} x'"],
    ['TypeError', 'Header \'Authorization\' has invalid value: \'Bearer Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-Ab3-xyz\n x\''], ['RangeError', 'argument does not match any normalization form'],
    ['TypeError', 'Right hand side of instanceof is not an object'], ['TypeError', 'Prototype value can only be an object or null'],
    ['TypeError', 'Reflect.ownKeys requires the first argument be an object'], ['TypeError', 'WeakMap keys must be objects or non-registered symbols'],
    ['TypeError', 'Can only call Element.append on instances of Element'], ['TypeError', "Argument 1 ('node') to Node.appendChild must be an instance of Node"], ['Error', 'topic {V} refused'],
    ['TypeError', "V is not an Object. (evaluating ''x' in V')"], ['TypeError', "TOK is not an Object. (evaluating ''x' in TOK')"], ['InvalidCharacterError', "Invalid attribute name: '{V} x'"],
    ['RangeError', 'currency is not a well-formed currency code'], ['TypeError', "V is not an Object. (evaluating ''id' in V')"], ['TypeError', 'Array.prototype.map callback must be a function'],
    ['TypeError', 'Object prototype may only be an Object or null.'], ['TypeError', 'Spread syntax requires ...iterable[Symbol.iterator] to be a function'],
    ['TypeError', 'V is not a function. (In \'V()\', \'V\' is "{V}")'], ['TypeError', 'Promise constructor takes a function argument'],
    ['TypeError', 'Array.prototype.sort requires the comparator argument to be a function or undefined'], ['TypeError', 'WeakSet values must be objects or non-registered symbols'],
    ['TypeError', 'Method is not a valid HTTP token.'], ['SyntaxError', 'The name of this property is not a custom property name.'], ['Error', 'Reminder: {V}'],
    ['SyntaxError', 'Parsing pseudo-element selector failed'], ['NotSupportedError', 'The operation is not supported.'],
    ['SyntaxError', 'Custom element name must have a lowercase ASCII letter as its first character'], ['ReferenceError', "Can't find variable: MediaRecorder"],
    ['InvalidCharacterError', "Invalid name: '{V} x'"], ['TypeError', '{V} cannot be parsed.'], ['InvalidCharacterError', "Invalid doctype name: '{V} x'"],
    ['NotSupportedError', "Lock name cannot start with '-'"], ['TypeError', "null is not an object (evaluating 'null.x')"], ['Error', '{V}'],
    ['TypeError', "undefined is not an object (evaluating 'o[V].x')"], ['TypeError', "undefined is not an object (evaluating 'o[V] = 1')"],
    ['TypeError', "null is not an object (evaluating 'o[V] = 1')"], ['ReferenceError', "Cannot access 'later' before initialization."], ['RangeError', 'Maximum call stack size exceeded.'],
    ['ReferenceError', "Can't find variable: undefinedThing"], ['TypeError', "o.updateItems is not a function. (In 'o.updateItems()', 'o.updateItems' is undefined)"], ['TypeError', 'Load failed'],
    ['TypeError', "Object is not a constructor (evaluating 'new x()')"], ['TypeError', 'number is not iterable'], ['TypeError', "Cannot destructure property 'a' from null or undefined value"],
    ['SyntaxError', 'JSON Parse error: Unexpected identifier "insulin"'], ['SyntaxError', "'{V} {ab}' is not a valid selector."],
    ['SyntaxError', 'Custom element name contains a character that is not allowed'], ['InvalidCharacterError', "Invalid local name in '{V} x'"],
    ['SyntaxError', 'JSON Parse error: Unexpected identifier "{V}"'], ['SyntaxError', 'Custom element name must contain a hyphen'],
  ],
};

const SENTENCE = 'Buy insulin for mum';
const COLON = 'insulin: Buy milk for mum';
const ONE = 'Insulin';
const TOPICS = ['mumsremindertopi', 'petersremindertopicabc', 'mumsremindertopic'.repeat(4).slice(0, 64)];
const LEAK = /\bbuy\b|insulin|milk|\bmum\b|petersrem|mumsrem|Ab3-/i;
const fill = (template, value) => template.replaceAll('{V}', value).replaceAll('{v}', value.toLowerCase()).replaceAll('{ab}', 'a b '.repeat(700));

describe('the messages the probes made browsers write', () => {
  test('the values are what the rows need: a sentence, a colon, one word, and topics of 16, 22 and 64 letters only', () => {
    assert.deepEqual(TOPICS.map((t) => t.length), [16, 22, 64]);
    for (const t of TOPICS) assert.match(t, /^[a-z]+$/);
    for (const engine of ENGINES) assert.ok(TEMPLATES[engine].length > 60, `${engine} has its rows`);
  });

  for (const engine of ENGINES) {
    test(`${engine}: nothing of a title of several words, one with a colon, or a topic of letters only is kept`, () => {
      const leaks = [];
      for (const value of [SENTENCE, COLON, ...TOPICS]) {
        for (const [name, template] of TEMPLATES[engine]) {
          const msg = kept(engine, name, fill(template, value));
          if (LEAK.test(msg) || TOPICS.some((t) => msg.includes(t.slice(0, 8)))) leaks.push({ value, template, msg });
        }
      }
      assert.deepEqual(leaks, []);
    });
  }

  // What may remain (the brief's item 2): one word, where a browser names the property it stopped at. WebKit prints the source instead.
  const REMAINS = {
    chromium: ["Cannot read properties of undefined (reading '{V}')", "Cannot set properties of undefined (setting '{V}')", "Cannot set properties of null (setting '{V}')"],
    firefox: ['can\'t access property "{V}", o is undefined', 'can\'t access property "{V}", o is null'],
    webkit: [],
  };

  for (const engine of ENGINES) {
    test(`${engine}: of a one-word title only a property's own name may remain`, () => {
      const remaining = TEMPLATES[engine].filter(([name, template]) => /insulin/i.test(kept(engine, name, fill(template, ONE)))
        && template.includes('{V}')).map(([, template]) => template);
      assert.deepEqual(remaining, REMAINS[engine]);
      const literal = TEMPLATES[engine].filter(([name, template]) => !template.includes('{V}') && /insulin/i.test(kept(engine, name, fill(template, ONE))));
      assert.deepEqual(literal, [], 'and no row keeps a value that an engine cut or changed');
    });
  }

  test('the one word that remains is what it looks like', () => {
    assert.equal(kept('chromium', 'TypeError', "Cannot read properties of undefined (reading 'Insulin')"), "TypeError: Cannot read properties of undefined (reading 'Insulin')");
    assert.equal(kept('firefox', 'TypeError', 'can\'t access property "Insulin", o is undefined'), 'TypeError: can\'t access property "Insulin", o is undefined');
    assert.equal(kept('webkit', 'TypeError', "undefined is not an object (evaluating 'o[W]')"), "TypeError: undefined is not an object (evaluating 'o[W]')");
  });
});

// ---------- Each known form ----------

/** [name, message, what is kept after `<name>: `]; a row without the third is kept as it is. */
const FORMS = {
  chromium: [
    ['SyntaxError', 'Unexpected token \'B\', "Buy insulin" is not valid JSON', 'JSON that could not be read'],
    ['SyntaxError', 'Unexpected end of JSON input', 'JSON that could not be read'],
    ['TypeError', "Failed to construct 'URL': Invalid URL", 'not a valid URL'],
    ['TypeError', "Cannot read properties of undefined (reading 'map')"], ['TypeError', "Cannot set properties of null (setting 'done')"],
    ['TypeError', 'o.a is not a function'], ['TypeError', 'o[V] is not a function'], ['TypeError', 'x is not a constructor'], ['TypeError', '5 is not iterable'],
    ['ReferenceError', 'undefinedThing is not defined'], ['ReferenceError', "Cannot access 'later' before initialization"],
    ['TypeError', 'Assignment to constant variable.'], ['RangeError', 'Maximum call stack size exceeded'], ['TypeError', 'Failed to fetch'],
    ['SyntaxError', "Failed to execute 'querySelector' on 'Document': 'x!' is not a valid selector.", "Failed to execute 'querySelector' on 'Document'"],
    ['TypeError', "Failed to construct 'Headers': Invalid name", "Failed to construct 'Headers'"],
    ['SyntaxError', "Failed to execute 'querySelectorAll' on 'DocumentFragment': 'x!' is not a valid selector.", "Failed to execute 'querySelectorAll' on 'DocumentFragment'"],
  ],
  firefox: [
    ['SyntaxError', 'JSON.parse: unexpected character at line 1 column 1 of the JSON data', 'JSON that could not be read'],
    ['TypeError', 'URL constructor: Call mum today is not a valid URL.', 'not a valid URL'],
    ['TypeError', 'can\'t access property "map", o.items is undefined'], ['TypeError', 'can\'t access property "x" of null'],
    ['TypeError', 'can\'t access property "x", o[V] is undefined'], ['ReferenceError', "can't access lexical declaration 'later' before initialization"],
    ['TypeError', 'o is undefined'], ['TypeError', 'o.a is not a function'], ['TypeError', 'x is not a constructor'], ['TypeError', '5 is not iterable'],
    ['ReferenceError', 'undefinedThing is not defined'], ['InternalError', 'too much recursion'], ['TypeError', 'NetworkError when attempting to fetch resource.'],
    ['SyntaxError', "Document.querySelector: 'Call mum!' is not a valid selector", 'Document.querySelector'],
    ['TypeError', 'Headers.append: buy insulin for mum is an invalid header name.', 'Headers.append'],
    ['TypeError', 'Window.fetch: Invalid request method Buy insulin x.', 'Window.fetch'],
    ['InvalidCharacterError', 'DOMImplementation.createDocumentType: Invalid doctype name', '[code].[code]'],
  ],
  webkit: [
    ['SyntaxError', 'JSON Parse error: Unexpected identifier "Buy"', 'JSON that could not be read'],
    ['TypeError', '"Buy insulin" cannot be parsed as a URL.', 'not a valid URL'],
    ['TypeError', "undefined is not an object (evaluating 'o.items.map')"], ['TypeError', "null is not an object (evaluating 'null.x')"],
    ['TypeError', "undefined is not a function (evaluating 'o.map')"], ['TypeError', 'number is not iterable'],
    ['TypeError', 'o.a is not a function. (In \'o.a()\', \'o.a\' is "Buy insulin")', 'o.a is not a function'],
    ['TypeError', "o[V] is not a function. (In 'o[V]()', 'o[V]' is undefined)", 'o[V] is not a function'],
    ['TypeError', 'Load failed'], ['RangeError', 'Maximum call stack size exceeded.'],
  ],
};

/** The app's own errors as each engine wrote their stacks (from the real modules, the origin changed). */
const OWN = {
  chromium: [
    ['patchItem: patch.nope is not an item field', `TypeError: patchItem: patch.nope is not an item field\n    at Module.patchItem (${O}/src/core/schema.js:461:49)\n    at d.openDialog.title (eval at evaluate (:370:30), <anonymous>:4:32)\n    at async <anonymous>:396:30`, ['at Module.patchItem (src/core/schema.js:461:49)']],
    ['openDateDialog: title must be a string', `TypeError: openDateDialog: title must be a string\n    at typeError (${O}/src/ui/dialog-date.js:16:29)\n    at Module.openDateDialog (${O}/src/ui/dialog-date.js:27:40)`, ['at typeError (src/ui/dialog-date.js:16:29)', 'at Module.openDateDialog (src/ui/dialog-date.js:27:40)']],
    ['createShell: the page has no #new-button', `TypeError: createShell: the page has no #new-button\n    at Module.createShell (${O}/src/ui/shell.js:24:48)`, ['at Module.createShell (src/ui/shell.js:24:48)']],
  ],
  firefox: [
    ['patchItem: patch.nope is not an item field', `patchItem@${O}/src/core/schema.js:461:49\n@debugger eval code line 370 > eval:4:32\nasync*evaluate@debugger eval code:372:16\n@debugger eval code:1:44\n`, ['at patchItem (src/core/schema.js:461:49)']],
    ['openDateDialog: title must be a string', `typeError@${O}/src/ui/dialog-date.js:16:29\nopenDateDialog@${O}/src/ui/dialog-date.js:27:40\n`, ['at typeError (src/ui/dialog-date.js:16:29)', 'at openDateDialog (src/ui/dialog-date.js:27:40)']],
    ['createShell: the page has no #new-button', `createShell@${O}/src/ui/shell.js:24:48\n`, ['at createShell (src/ui/shell.js:24:48)']],
  ],
  webkit: [
    ['patchItem: patch.nope is not an item field', `patchItem@${O}/src/core/schema.js:461:62\n@\n@\n@`, ['at patchItem (src/core/schema.js:461:62)']],
    ['openDateDialog: title must be a string', `typeError@${O}/src/ui/dialog-date.js:16:42\nopenDateDialog@${O}/src/ui/dialog-date.js:27:49\n@\n@\n@`, ['at typeError (src/ui/dialog-date.js:16:42)', 'at openDateDialog (src/ui/dialog-date.js:27:49)']],
    ['createShell: the page has no #new-button', `createShell@${O}/src/ui/shell.js:24:61\n@\n@\n@`, ['at createShell (src/ui/shell.js:24:61)']],
  ],
};

describe('a message of a known form is kept', () => {
  for (const engine of ENGINES) {
    test(`${engine}: each form it writes`, () => {
      for (const [name, message, expected = message] of FORMS[engine]) assert.equal(kept(engine, name, message), `${name}: ${expected}`, message);
    });

    test(`${engine}: the app's own messages with their real stacks, and the frames`, () => {
      for (const [message, stack, frames] of OWN[engine]) {
        const entry = noteOne({ error: { name: 'TypeError', message, stack } });
        assert.equal(entry.msg, `TypeError: ${message}`);
        assert.deepEqual(entry.frames, frames, message);
      }
    });
  }

  test("the app's own, with a real stack of this run", () => {
    let caught;
    try {
      patchItem({}, { nope: 1 });
    } catch (e) {
      caught = e;
    }
    const entry = noteOne({ error: caught }, pathToFileURL(REPO_ROOT).href.replace(/\/$/, ''));
    assert.equal(entry.msg, 'TypeError: patchItem: patch.nope is not an item field');
    assert.match(entry.frames[0], /^at patchItem \(src\/core\/schema\.js:\d+:\d+\)$/);
  });

  test("the app's own form needs its function among the frames, anywhere in the first 60 lines", () => {
    const stack = (at) => `${Array.from({ length: at }, (_, i) => `f${i}@${O}/src/a.js:1:1`).join('\n')}\nlater@${O}/src/a.js:1:1`;
    const msg = (message, at = 0) => noteOne({ error: { name: 'TypeError', message, stack: stack(at) } }).msg;
    assert.equal(msg('later: id must be a string'), 'TypeError: later: id must be a string');
    assert.equal(msg('later: id must be a string', 40), 'TypeError: later: id must be a string', 'the sixth frame and on still vouch');
    assert.equal(msg('later: id must be a string', 60), `TypeError: ${LEFT_OUT}`, 'line 61 is not read');
    assert.equal(msg('earlier: id must be a string'), `TypeError: ${LEFT_OUT}`);
    assert.equal(msg('late: id must be a string'), `TypeError: ${LEFT_OUT}`, 'a part of a name is no name');
    assert.equal(noteOne({ error: { name: 'TypeError', message: 'insulin: Buy milk for mum' } }).msg, `TypeError: ${LEFT_OUT}`, 'no stack, no voucher');
  });

  test("the word before a function in a frame (`async`, `new`, `get`, `set`, Firefox's `async*`) is no function name", () => {
    const msg = (engine, message, name) => noteOne({ error: {
      name: 'TypeError', message, stack: engine === 'chromium' ? `TypeError: ${message}\n    at ${name} (${O}/a.js:1:2)` : `${name}@${O}/a.js:1:2`,
    } }).msg;
    // the frame names as the engines write them for an async function, a constructor, a getter and a setter
    const rows = [
      ['chromium', 'new: Buy insulin for mum is not a constructor', 'new Saver'], ['chromium', 'new: Buy insulin for mum', 'new Saver'],
      ['chromium', 'async: Buy insulin for mum', 'async save'], ['chromium', 'async: Buy insulin for mum', 'async window.run'],
      ['chromium', 'get: Buy insulin for mum', 'get p'], ['chromium', 'set: Buy insulin for mum', 'set p'],
      ['firefox', 'async: Buy insulin for mum', 'async*save'], ['firefox', 'async: Buy insulin for mum', 'async*window.run/<'],
      ['firefox', 'get: Buy insulin for mum', 'get p'], ['firefox', 'set: Buy insulin for mum', 'set p'],
      ['webkit', 'async: Buy insulin for mum', 'async outer'],
    ];
    for (const [engine, message, name] of rows) assert.equal(msg(engine, message, name), `TypeError: ${LEFT_OUT}`, `${engine}, ${name}: ${message}`);
    // the function after that word still vouches, and so does one that is really called get or set
    const own = [
      ['chromium', 'save: id must be a string', 'async save'], ['firefox', 'save: id must be a string', 'async*save'], ['webkit', 'outer: id must be a string', 'async outer'],
      ['chromium', 'p: id must be a string', 'get p'], ['firefox', 'run: id must be a string', 'async*window.run/<'],
      ['chromium', 'get: key must be a string', 'Object.get'], ['chromium', 'set: key must be a string', 'set'], ['firefox', 'get: key must be a string', 'get'],
    ];
    for (const [engine, message, name] of own) assert.equal(msg(engine, message, name), `TypeError: ${message}`, `${engine}, ${name}: ${message}`);
  });

  test("the app's own form is one line of names and words, no address, no sentence with a colon, 200 characters at most", () => {
    const msg = (message) => noteOne({ error: { name: 'TypeError', message, stack: `patchItem@${O}/src/a.js:1:1` } }).msg;
    assert.equal(msg("patchItem: it's [a] (b) #c, d-e. \"f\""), "TypeError: patchItem: it's [a] (b) #c, d-e. \"f\"");
    assert.equal(msg(`patchItem: ${'a '.repeat(100)}`), `TypeError: patchItem: ${'a '.repeat(100)}`);
    for (const rest of [`${'a '.repeat(100)}b`, 'see http://x', 'a@b.test', 'title: milk', 'x = 1', 'a/b', '']) assert.equal(msg(`patchItem: ${rest}`), `TypeError: ${LEFT_OUT}`, rest);
  });

  test('every run of 16 or more of letters, digits, _ and - is [code], also a long function name, and a name of 15 stays', () => {
    const msg = (message) => noteOne({ error: { name: 'TypeError', message, stack: `createPreviewCopyAdapter@${O}/src/a.js:1:1` } });
    assert.equal(msg('createPreviewCopyAdapter: doc must be a document').msg, 'TypeError: [code]: doc must be a document');
    assert.deepEqual(msg('createPreviewCopyAdapter: doc must be a document').frames, ['at createPreviewCopyAdapter (src/a.js:1:1)']);
    assert.equal(msg('a_b-c_d-e_f-g_h is not a function').msg, `TypeError: ${LEFT_OUT}`, 'a - is no part of an expression');
    assert.equal(msg(`o.${'a'.repeat(15)} is not a function`).msg, `TypeError: o.${'a'.repeat(15)} is not a function`);
    assert.equal(msg(`o.${'a'.repeat(16)} is not a function`).msg, 'TypeError: o.[code] is not a function');
    assert.equal(msg(`Headers.${'a'.repeat(16)}: x`).msg, 'TypeError: Headers.[code]');
    assert.equal(msg('createPreviewCopyAdapter: f_abcdefghijklmnop failed').msg, 'TypeError: [code]: [code] failed');
  });

  test('any other message is left out: an unknown sentence, another language, a long one, a value alone', () => {
    for (const message of ['Something odd happened to Buy insulin', 'Die Eigenschaft von undefined kann nicht gelesen werden', 'x'.repeat(501), 'Insulin',
      'o.a is not a function for Buy insulin', 'Buy insulin is not a function', 'Cannot read properties of undefined (reading \'Buy insulin\')',
      'Cannot read properties of undefined (reading map)', 'can\'t access property "a b", o is undefined', 'Assignment to constant variable. Buy insulin', 'x',
      'Failed to fetch Buy insulin', "Failed to execute 'querySelector' on 'Document' Buy insulin", "o is undefined (evaluating 'a b')",
      "undefined is not an object (evaluating 'o[\"Buy\"]')", "Cannot access 'Buy insulin' before initialization", "can't access lexical declaration 'Buy insulin' before initialization",
      "Failed to execute 'Buy insulin' on 'Document': x", "Failed to execute 'append' on 'Buy insulin': x", "Failed to construct 'Buy insulin': x"]) {
      assert.equal(kept('chromium', 'TypeError', message), `TypeError: ${LEFT_OUT}`, message);
    }
  });

  test('a URL message of 2,800 characters and a JSON one of the same size are one sentence', () => {
    const long = `Call mum today ${'a b '.repeat(700)}`;
    assert.equal(kept('webkit', 'TypeError', `"${long}" cannot be parsed as a URL.`), 'TypeError: not a valid URL');
    assert.equal(kept('chromium', 'SyntaxError', `Unexpected token 'B', "${long}" is not valid JSON`), 'SyntaxError: JSON that could not be read');
  });

  test('control characters and line breaks become one space, and a name that is no plain name is Error', () => {
    assert.equal(kept('webkit', 'TypeError', `o.items\n\r\t${String.fromCharCode(0x2028)}is undefined`), 'TypeError: o.items is undefined');
    for (const name of ['Buy insulin', 'insulin', 'Mum.x', 'A'.repeat(41), '']) assert.equal(noteOne({ error: { name, message: 'o is undefined' } }).msg, 'Error: o is undefined', name);
    assert.equal(noteOne({ error: { name: 'A'.repeat(40), message: 'o is undefined' } }).msg, `${'A'.repeat(40)}: o is undefined`);
  });
});

// ---------- What is noted ----------

describe('the log', () => {
  test('a thrown or rejected value that is no error is the one sentence, never its text', () => {
    const throwing = { get name() { throw new Error('Buy insulin'); }, get message() { throw new Error('Buy insulin'); }, get stack() { throw new Error('x'); } };
    for (const value of ['Buy insulin for mum', 7, false, throwing, {}, { name: 'TypeError' }, { message: 'Buy insulin' }, () => 'Buy insulin']) {
      assert.equal(noteOne({ error: value }).msg, NOT_AN_ERROR, String(typeof value));
    }
    assert.equal(noteOne({ error: null }).msg, NOT_AN_ERROR);
    assert.equal(noteOne({ error: undefined }).msg, NOT_AN_ERROR);
    assert.equal(noteOne({ error: 'Buy insulin', message: 'Uncaught Buy insulin', filename: `${O}/src/main.js` }).msg, NOT_AN_ERROR);
  });

  test("without an error object the event's message is read: less `Uncaught ` and a name in front", () => {
    const msg = (message) => noteOne({ error: null, message }).msg;
    assert.equal(msg('Uncaught TypeError: x is not a function'), 'TypeError: x is not a function');
    assert.equal(msg('TypeError: x is not a function'), 'TypeError: x is not a function');
    assert.equal(msg('Uncaught Insulin: x is not a function'), 'Error: x is not a function', 'a name from data is not taken');
    assert.equal(msg('Insulin: Buy milk'), `Error: ${LEFT_OUT}`);
    assert.equal(msg('Uncaught null'), `Error: ${LEFT_OUT}`);
    assert.equal(msg('Uncaught patchItem: id must be a string'), `Error: ${LEFT_OUT}`, 'no frames vouch');
  });

  test('a note never throws, whatever it is given', () => {
    const log = createErrorLog({ origin: O });
    for (const input of [undefined, null, 5, {}, { get error() { throw new Error('x'); } }, { error: { name: 'Error', message: 'm', get stack() { throw new Error('x'); } } }]) {
      assert.doesNotThrow(() => log.note(input));
    }
  });

  test('harmless errors are skipped: ResizeObserver, Script error, AbortError', () => {
    for (const input of [{ message: 'ResizeObserver loop limit exceeded' }, { message: 'ResizeObserver loop completed with undelivered notifications.' },
      { message: 'Script error.' }, { message: 'Script error' }, { error: { name: 'AbortError', message: 'The operation was aborted.' } },
      { message: 'Uncaught AbortError: x' }, { message: 'Uncaught (in promise) AbortError: x' },
      { error: { name: 'Error', message: 'ResizeObserver loop limit exceeded' }, message: 'x' }]) {
      assert.equal(noteOne(input), undefined, JSON.stringify(input.message ?? input.error.name));
    }
    assert.ok(noteOne({ error: { name: 'ReferenceError', message: 'AbortController is not defined' } }), 'another error that names it is kept');
  });

  const at = (h, m, s) => new Date(2026, 11, 27, h, m, s).getTime();
  const errorAt = (line, message = 'o is undefined') => ({ error: { name: 'TypeError', message, stack: `f@${O}/src/a.js:${line}:1` } });

  test('the last five, oldest first, each with its time and its kind, as frozen copies', () => {
    let clock = at(9, 5, 7);
    const log = createErrorLog({ origin: O, now: () => clock });
    for (let i = 1; i <= 7; i++) {
      log.note(errorAt(i));
      clock += 1000;
    }
    const list = log.list();
    assert.equal(list.length, 5);
    assert.deepEqual(list.map((e) => e.frames[0]), [3, 4, 5, 6, 7].map((i) => `at f (src/a.js:${i}:1)`));
    assert.deepEqual(list[0], { at: '09:05:09', kind: 'uncaught', msg: 'TypeError: o is undefined', frames: ['at f (src/a.js:3:1)'], n: 1 });
    assert.ok(Object.isFrozen(list[0]) && Object.isFrozen(list[0].frames));
    list.length = 0;
    assert.equal(log.list().length, 5, 'the list is a copy');
    log.note(errorAt(8));
    assert.equal(log.list()[0].frames[0], 'at f (src/a.js:4:1)');
  });

  test('the same message and first frame as the last one counts up, with the time of the last', () => {
    let clock = at(9, 0, 0);
    const log = createErrorLog({ origin: O, now: () => clock });
    log.note(errorAt(1));
    clock = at(10, 1, 2);
    log.note(errorAt(1));
    log.note(errorAt(1));
    assert.deepEqual(log.list().map((e) => [e.at, e.n]), [['10:01:02', 3]]);
    log.note(errorAt(2));
    log.note(errorAt(2, 'x is undefined'));
    log.note(errorAt(1));
    assert.deepEqual(log.list().map((e) => e.n), [3, 1, 1, 1], 'another frame, another message and a repeat that is not the last one are entries of their own');
  });

  test('a repeat is counted to a million at most', () => {
    const log = createErrorLog({ origin: O, now: () => 0 });
    for (let i = 0; i < 1e6 + 2; i++) log.note({ error: 1 });
    assert.equal(log.list()[0].n, 1e6);
  });

  test('an origin is needed', () => {
    for (const options of [undefined, {}, { origin: '' }, { origin: 5 }]) assert.throws(() => createErrorLog(options), { name: 'TypeError', message: 'createErrorLog: origin must be a string' });
  });

  test("watchErrors listens to the window's two events, with the window's origin", () => {
    const listeners = new Map();
    const log = watchErrors({ location: { origin: O }, addEventListener: (type, fn) => listeners.set(type, fn) });
    assert.deepEqual([...listeners.keys()], ['error', 'unhandledrejection']);
    listeners.get('error')({ error: null, message: 'Uncaught TypeError: x is not a function', filename: `${O}/src/main.js` });
    listeners.get('error')({ error: null, message: 'Uncaught TypeError: y is not a function', filename: 'chrome-extension://abc/c.js' });
    listeners.get('unhandledrejection')({ reason: 'Buy insulin' });
    assert.deepEqual(log.list().map((e) => e.msg), ['TypeError: x is not a function', NOT_AN_ERROR]);
  });
});

// ---------- Frames ----------

const framesOf = (stack, extra = {}) => noteOne({ error: { name: 'TypeError', message: 'o is undefined', stack }, ...extra })?.frames;

describe('frames are built from the lines with an own address', () => {
  test('the three engines', () => {
    assert.deepEqual(framesOf(`TypeError: o is undefined\n    at Object.g [as Buy insulin for mum] (${O}/probe-mod.js:2:98)\n    at asCall (${O}/probe-mod.js:2:123)\n    at Array.map (<anonymous>)\n    at async <anonymous>:396:30`),
      ['at Object.g (probe-mod.js:2:98)', 'at asCall (probe-mod.js:2:123)']);
    assert.deepEqual(framesOf(`anon/<@${O}/probe-mod.js:2:307\nanon@${O}/probe-mod.js:2:298\n@debugger eval code line 370 > eval:1:133\nasync*evaluate@debugger eval code:372:16\n`),
      ['at anon/< (probe-mod.js:2:307)', 'at anon (probe-mod.js:2:298)']);
    assert.deepEqual(framesOf(`@${O}/probe-mod.js:2:311\nmap@[native code]\nanon@${O}/probe-mod.js:2:301\nmodule code@${O}/probe-mod.js:1:1\n@\n`),
      ['at probe-mod.js:2:311', 'at anon (probe-mod.js:2:301)', 'at probe-mod.js:1:1']);
  });

  test('a line with no name, an async one and a new one', () => {
    assert.deepEqual(framesOf(`    at ${O}/a.js:1:2\n    at async ${O}/a.js:3:4\n    at async run (${O}/a.js:5:6)\n    at new Store (${O}/a.js:7:8)`),
      ['at a.js:1:2', 'at a.js:3:4', 'at async run (a.js:5:6)', 'at new Store (a.js:7:8)']);
  });

  test('the folders stay, the host and the query go, and a path that is no plain path is `page`', () => {
    assert.deepEqual(framesOf(`a@${O}/src/core/reminders.js:1:2\nb@${O}/src/net/reminders.js:3:4\nc@${O}/src/ui/list.js?v=2#x:5:6\nd@${O}/:7:8\ne@${O}/%20insulin:9:1`),
      ['at a (src/core/reminders.js:1:2)', 'at b (src/net/reminders.js:3:4)', 'at c (src/ui/list.js:5:6)', 'at d (page:7:8)', 'at e (page:9:1)']);
  });

  test("a name with other spaces is left out, and a property's name in ` [as ...]` goes", () => {
    assert.deepEqual(framesOf(`Buy insulin for mum@${O}/a.js:1:2\n    at Buy insulin for mum (${O}/a.js:3:4)\n    at Object.Buy insulin for mum [as x] (${O}/a.js:5:6)\n    at Object.g [as insulin] (${O}/a.js:7:8)\no["a b"]@${O}/a.js:9:1`),
      ['at a.js:1:2', 'at a.js:3:4', 'at a.js:5:6', 'at Object.g (a.js:7:8)', 'at a.js:9:1']);
  });

  test('a stack that starts with the message loses it first, so a line of a value that looks like a frame is not read', () => {
    const message = `x\n    at Buy (${O}/insulin.js:1:2)\nmum@${O}/mum.js:1:2`;
    for (const head of [`TypeError: ${message}`, message]) {
      assert.deepEqual(noteOne({ error: { name: 'TypeError', message, stack: `${head}\n    at run (${O}/a.js:3:4)` } }).frames, ['at run (a.js:3:4)'], head.slice(0, 10));
    }
    assert.deepEqual(framesOf(`o is undefined: in a frame\n    at run (${O}/a.js:3:4)`), ['at run (a.js:3:4)']);
  });

  test("Chromium's `Failed to ...: ` messages have a prefix that the stack's head lacks: a line of the message is still no frame", () => {
    for (const end of ['\n', '\r\n']) {
      const value = ['Notes', `    at insulin (${O}/buy-insulin-for-mum-555-1234.js:1:2)`, 'end'].join(end);
      const entry = noteOne({ error: {
        name: 'TypeError', message: `Failed to construct 'Request': '${value}' is not a valid HTTP method.`,
        stack: `TypeError: '${value}' is not a valid HTTP method.\n    at run (${O}/a.js:3:4)`,
      } });
      assert.equal(entry.msg, "TypeError: Failed to construct 'Request'");
      assert.deepEqual(entry.frames, ['at run (a.js:3:4)'], JSON.stringify(end));
    }
  });

  test('six at most, and a frame of 300 characters at most', () => {
    const stack = Array.from({ length: 9 }, (_, i) => `f${i}@${O}/a.js:${i + 1}:1`).join('\n');
    assert.equal(framesOf(stack).length, LIMITS.frames);
    assert.equal(LIMITS.frames, 6);
    assert.equal(framesOf(`f@${O}/a.js:${'1'.repeat(400)}:1`)[0].length, LIMITS.frame);
  });

  test('an error from elsewhere is not noted: the first frame with an address decides', () => {
    const extension = 'chrome-extension://abcdefgh/content.js';
    for (const stack of [`    at f (${extension}:1:2)\n    at g (${O}/a.js:1:2)`, 'f@moz-extension://abc/content.js:1:2\n', `g@safari-web-extension://abc/c.js:1:2\nh@${O}/a.js:1:1`]) {
      assert.equal(framesOf(stack), undefined, stack);
    }
    assert.equal(framesOf(`    at f (${O}.evil/a.js:1:2)`), undefined, 'another host that starts like this one');
    assert.equal(framesOf('    at f (http://127.0.0.1:40001/a.js:1:2)'), undefined, 'another port');
    assert.equal(framesOf(`    at f (${extension}:1:2)`, { filename: `${O}/a.js` }), undefined, 'the frames count before the file');
    assert.deepEqual(framesOf(`    at g (${O}/a.js:1:2)\n    at f (${extension}:1:2)`), ['at g (a.js:1:2)']);
    assert.deepEqual(framesOf(`    at g (${O}/a.js:1:2)`, { filename: extension }), ['at g (a.js:1:2)']);
  });

  test('without a frame with an address the file decides, and an error with neither is kept', () => {
    assert.equal(framesOf('', { filename: 'chrome-extension://abc/c.js' }), undefined);
    assert.deepEqual(framesOf('', { filename: `${O}/src/main.js` }), []);
    assert.deepEqual(framesOf('', { filename: '' }), []);
    assert.deepEqual(framesOf('    at Array.map (<anonymous>)\n    at eval (<anonymous>:1:1)\nmap@[native code]'), []);
    assert.equal(noteOne({ error: 'Buy insulin', filename: 'chrome-extension://abc/c.js' }), undefined);
    assert.ok(noteOne({ error: 'Buy insulin' }));
  });
});

// ---------- The report ----------

const UA = {
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0',
  ff: 'Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15',
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
  cros: 'Mozilla/5.0 (X11; CrOS x86_64 16328.65.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
};

const detailsWith = (over = {}) => detailsOf({ version: '1.9.0', build: '2e02d6440bc9be5e', ua: UA.chrome, width: 1440, height: 900, dpr: 1.25, errors: [], ...over });
const entryOf = (over = {}) => ({ at: '09:05:07', kind: 'uncaught', msg: 'TypeError: o is undefined', frames: ['at f (src/a.js:1:2)'], n: 1, ...over });
const fullReport = () => reportOf({ kind: 'problem', text: 'It broke.\nTwice.', steps: '1. Open it', email: 'a@example.com' },
  detailsWith({ errors: [entryOf({ n: 3 }), entryOf({ at: '09:06:00', msg: 'Error: message left out', frames: ['at g (src/b.js:3:4)', 'at src/c.js:5:6'] })] }));
/** What v1.9.1 will send of a report. */
const envelope = (report) => ({ v: 1, ...report, website: '', elapsed: 5 });
const roundTrip = (report) => validate(envelope(report)).report;

describe('the technical details', () => {
  test('the build, the browser and its major version, the system, the window; never the user agent', () => {
    assert.deepEqual(detailsWith(), { build: '1.9.0 (2e02d6440bc9be5e)', browser: 'Chrome 141', system: 'Windows', window: '1440×900 at 1.25×', errors: [] });
    assert.doesNotMatch(JSON.stringify(detailsWith()), /Mozilla|AppleWebKit/);
    assert.equal(detailsWith({ dpr: 2.6249999 }).window, '1440×900 at 2.62×');
    assert.equal(detailsWith({ dpr: undefined }).window, '1440×900 at 1×');
  });

  test("Folio's rows for the browser and the system", () => {
    const rows = [[UA.chrome, 'Chrome 141', 'Windows'], [UA.edge, 'Edge 141', 'Windows'], [UA.ff, 'Firefox 143', 'Linux'], [UA.safari, 'Safari 18', 'macOS'],
      [UA.ios, 'Chrome 141', 'iOS'], [UA.android, 'Chrome 141', 'Android'], [UA.cros, 'Chrome 141', 'ChromeOS'], ['', 'unknown', 'unknown']];
    for (const [ua, browser, system] of rows) {
      const d = detailsWith({ ua });
      assert.deepEqual([d.browser, d.system], [browser, system], ua);
    }
    assert.equal(detailsWith({ ua: 'Mozilla/5.0 OPR/90.0' }).browser, 'Opera 90');
    assert.equal(detailsWith({ ua: 'x SamsungBrowser/27.0 Chrome/125.0' }).browser, 'Samsung Internet 27');
    assert.equal(detailsWith({ ua: 'x FxiOS/143.0' }).browser, 'Firefox 143');
    assert.equal(detailsWith({ ua: undefined }).system, 'unknown');
  });

  test('the errors go in as the log lists them, the last five', () => {
    const log = createErrorLog({ origin: O });
    log.note({ error: 'x' });
    const list = log.list();
    assert.equal(detailsWith({ errors: list }).errors[0], list[0]);
    const six = Array.from({ length: 6 }, (_, i) => entryOf({ n: i + 1 }));
    assert.deepEqual(detailsWith({ errors: six }).errors.map((e) => e.n), [2, 3, 4, 5, 6]);
    assert.deepEqual(detailsOf({ version: '1', build: 'b', ua: '', width: 1, height: 1, dpr: 1 }).errors, []);
  });
});

describe('the report is one that Folio takes as it is', () => {
  const same = (report) => assert.deepEqual(roundTrip(report), report);

  test('a full report, without details, and an idea with steps (which drops them)', () => {
    same(fullReport());
    same(reportOf({ kind: 'problem', text: 'x' }));
    const idea = reportOf({ kind: 'idea', text: 'An idea', steps: 'not for ideas' }, detailsWith());
    assert.equal(idea.steps, '');
    same(idea);
    assert.equal(reportOf({ kind: 'idea', text: 'x' }).details, null);
  });

  test('at every limit and one over it', () => {
    for (const [field, max] of [['text', LIMITS.text], ['steps', LIMITS.steps]]) {
      for (const n of [max, max + 1]) {
        const report = reportOf({ kind: 'problem', text: 't', [field]: 'x'.repeat(n) });
        assert.equal(report[field].length, max, `${field} ${n}`);
        assert.equal(report[field].endsWith('…'), n > max, `${field} ${n}`);
        same(report);
      }
    }
    for (const n of [LIMITS.email, LIMITS.email + 1]) {
      const report = reportOf({ text: 't', email: `a@b.${'c'.repeat(n - 4)}` });
      assert.equal(report.email.length, LIMITS.email, `email ${n}`);
      same(report);
    }
    for (const n of [LIMITS.errors, LIMITS.errors + 1]) {
      same(reportOf({ text: 't' }, detailsWith({ errors: Array.from({ length: n }, () => entryOf()) })));
    }
    const log = createErrorLog({ origin: O });
    const frames = Array.from({ length: LIMITS.frames + 1 }, (_, i) => `f@${O}/a.js:${'1'.repeat(400)}:${i}`).join('\n');
    for (let i = 0; i <= LIMITS.errors; i++) log.note({ error: { name: 'N', message: `${'x'.repeat(LIMITS.message + 1)}`, stack: `${'a'.repeat(i + 1)}@${O}/a.js:1:1\n${frames}` } });
    const report = reportOf({ text: 't' }, detailsWith({ errors: log.list() }));
    assert.equal(report.details.errors.length, LIMITS.errors);
    assert.equal(report.details.errors[0].frames.length, LIMITS.frames);
    same(report);
    assert.equal(LIMITS.message, 500);
  });

  test('line ends become \\n, the ends are trimmed, and the cut never splits a pair', () => {
    const report = reportOf({ text: '  a\r\nb\rc\n  ', steps: '\r\n1\r\n2\r\n', email: ' a@b.test ' });
    assert.deepEqual([report.text, report.steps, report.email], ['a\nb\nc', '1\n2', 'a@b.test']);
    same(report);
    const face = String.fromCodePoint(0x1f600);
    const split = reportOf({ text: `${'a'.repeat(LIMITS.text - 2)}${face}bb` });
    assert.equal(split.text, `${'a'.repeat(LIMITS.text - 2)}…`);
    same(split);
    const whole = reportOf({ text: `${'a'.repeat(LIMITS.text - 3)}${face}bb` });
    assert.equal(whole.text, `${'a'.repeat(LIMITS.text - 3)}${face}…`);
    same(whole);
  });

  test('an unpaired surrogate becomes U+FFFD, also at the cut, and a pair stays', () => {
    const bad = '\ufffd';
    assert.equal(reportOf({ text: 'a\ud800b\udc00c\ud83d\ude00' }).text, `a${bad}b${bad}c\ud83d\ude00`);
    const cut = reportOf({ text: `${'a'.repeat(LIMITS.text - 2)}\ud800bb` });
    assert.equal(cut.text, `${'a'.repeat(LIMITS.text - 2)}${bad}…`);
    same(cut);
  });

  test('a blank text is refused with `text`', () => {
    for (const text of ['', '  \r\n ']) assert.deepEqual(validate(envelope(reportOf({ kind: 'problem', text }))), { error: 'text' });
  });

  test('hostile fields', () => {
    const report = reportOf(JSON.parse('{"kind":"rant","text":{"toString":"x"},"steps":5,"email":["a@b.test"],"__proto__":{"website":"x"},"details":{"build":"x"},"extra":1}'));
    assert.deepEqual(report, { kind: 'problem', text: '', steps: '', email: '', details: null });
    assert.deepEqual(reportOf(undefined), report);
    same(reportOf({ kind: 'idea', text: '</pre><script>alert(1)</script>\u0000', email: '"<a>"@b.test' }));
  });
});

describe('the report as text', () => {
  test('a full report, literally', () => {
    assert.equal(textOf(fullReport()), [
      'Master Procrastinator feedback: a problem', '',
      'What happened:', 'It broke.', 'Twice.', '',
      'Steps:', '1. Open it', '',
      'Email: a@example.com', '',
      'Technical details:', 'Build: 1.9.0 (2e02d6440bc9be5e)', 'Browser: Chrome 141', 'System: Windows', 'Window: 1440×900 at 1.25×',
      'Recent uncaught errors:',
      '1. 09:05:07 TypeError: o is undefined (3 times)', '   at f (src/a.js:1:2)',
      '2. 09:06:00 Error: message left out', '   at g (src/b.js:3:4)', '   at src/c.js:5:6',
    ].join('\n'));
  });

  test('an idea, no email, no steps, no details, no errors and nothing written', () => {
    assert.equal(textOf(reportOf({ kind: 'idea', text: 'Sync', steps: 'x' })), 'Master Procrastinator feedback: an idea\n\nThe idea:\nSync\n\nEmail: none given');
    assert.equal(textOf(reportOf({})), 'Master Procrastinator feedback: a problem\n\nWhat happened:\n(nothing written)\n\nEmail: none given');
    assert.ok(textOf(reportOf({ text: 'x' }, detailsWith())).endsWith('\nWindow: 1440×900 at 1.25×\nRecent uncaught errors: none'));
  });

  test('every field of the report is in it, and a change of any one changes it', () => {
    const base = textOf(fullReport());
    const leaves = [];
    const walk = (value, path) => {
      if (value !== null && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, [...path, k]);
      else leaves.push({ path, value });
    };
    walk(fullReport(), []);
    assert.ok(leaves.length > 15, 'the report has its fields');
    for (const { path, value } of leaves) {
      const key = path.join('.');
      if (/errors\.\d+\.kind$/.test(key)) {
        assert.equal(value, 'uncaught', 'the only kind there is, which the heading shows');
        assert.match(base, /Recent uncaught errors:/);
        continue;
      }
      if (key === 'kind') assert.match(base, /a problem/);
      else assert.ok(base.includes(String(value)), `${key} is in the text`);
      const changed = structuredClone(fullReport());
      let at = changed;
      for (const k of path.slice(0, -1)) at = at[k];
      at[path.at(-1)] = key === 'kind' ? 'idea' : typeof value === 'number' ? value + 1 : `${value}z`;
      assert.notEqual(textOf(changed), base, `${key} changes the text`);
    }
    const fewer = structuredClone(fullReport());
    fewer.details.errors.pop();
    assert.notEqual(textOf(fewer), base);
    assert.notEqual(textOf({ ...fullReport(), details: null }), base);
  });

  test('a log gives no kind but uncaught', () => {
    const log = createErrorLog({ origin: O });
    for (const input of [{ error: { name: 'Error', message: 'x' } }, { error: 'x' }, { message: 'Uncaught TypeError: x is not a function', kind: 'shown' }, { error: { name: 'E', message: 'm', kind: 'shown' } }]) log.note(input);
    assert.deepEqual([...new Set(log.list().map((e) => e.kind))], ['uncaught']);
  });
});

describe('the email, the file name and an app message for the form', () => {
  test("Folio's rows for the email, which may be left out", () => {
    for (const ok of ['', undefined, null, 'a@b.test', `${'x'.repeat(193)}@b.test`]) assert.equal(emailOk(ok), true, String(ok));
    for (const no of ['a@b', 'a b@c.test', 'a@b.c', `${'x'.repeat(194)}@b.test`, '@b.test', 'a@@b.test', 'a@b.test\n', 5, ['a@b.test']]) assert.equal(emailOk(no), false, String(no));
  });

  test("the file's name has the local date", () => {
    assert.equal(reportName(new Date(2026, 0, 5, 0, 1).getTime()), 'master-procrastinator-feedback-2026-01-05.txt');
    assert.equal(reportName(new Date(2026, 11, 27, 23, 59)), 'master-procrastinator-feedback-2026-12-27.txt');
  });

  test("a theme's name goes: from the first quote to the last, or to the end without a closing one", () => {
    assert.equal(shownText('Saved the theme “Mum” now.'), 'Saved the theme “…” now.');
    assert.equal(shownText('The theme “Mum ” insulin” could not be saved.'), 'The theme “…” could not be saved.', 'a name with a closing quote in it');
    assert.equal(shownText('The theme “Mum “insulin” is gone.'), 'The theme “…” is gone.', 'a name with an opening quote in it');
    assert.equal(shownText('“A” and “Buy milk” are gone.'), '“…” are gone.');
    assert.equal(shownText('The theme “Buy insulin'), 'The theme “…”', 'never closed');
    assert.equal(shownText('A ” before “Buy insulin'), 'A ” before “…”', 'a closing quote before the opening one closes nothing');
    assert.equal(shownText('That item was deleted in another tab.'), 'That item was deleted in another tab.');
    assert.equal(shownText('“Buy”'), '“…”');
  });

  test("the app's own two sentences with quotes stay", () => {
    const own = [CREATED_NOT_SAVED, SEARCH_NOT_SAVED];
    for (const text of own) {
      assert.match(text, /“.*”/, 'it quotes a switch');
      assert.equal(shownText(text, own), text);
      assert.notEqual(shownText(text), text, 'without `own` it loses the name');
    }
    assert.equal(shownText(`${CREATED_NOT_SAVED} “Mum”`, own), 'Couldn\'t save “…”', 'another text is not one of them');
  });
});

describe('long input is fast', () => {
  test('100,000 characters of the worst shapes, in the message, the stack and a shown text', () => {
    const start = process.hrtime.bigint();
    for (const piece of ['a', "'a' ", 'a.', 'a: ', 'at x (', ' ', 'x\n', ':1', '@', '“']) {
      const long = piece.repeat(Math.ceil(100000 / piece.length));
      const log = createErrorLog({ origin: O });
      log.note({ error: { name: long, message: long, stack: long } });
      log.note({ error: { name: 'TypeError', message: `patchItem: ${long}`, stack: `at ${long}\n${long}` } });
      log.note({ message: long });
      shownText(long);
      reportOf({ text: long, steps: long, email: long });
    }
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    assert.ok(ms < 3000, `took ${ms} ms`);
  });
});
