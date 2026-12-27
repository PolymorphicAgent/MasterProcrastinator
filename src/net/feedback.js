// The feedback report (roadmap sections 5 and 7, v1.9.0; the brief's items 1 and 2), and the log of the page's uncaught errors. No import, no storage, no
// request, no log; pure but for `watchErrors`. The report's shape and limits are those of Folio's feedback service (its `validate()`, read at a75e784),
// which the tests run over what is built here; the builder is ported in spirit from Folio's feedback.js.
//
//   reportOf(fields, details)   { kind, text, steps, email, details } from the form's fields: line ends made `\n`, trimmed, unpaired surrogates made
//                               U+FFFD, cut at the limit with `…` (never inside a pair); `steps` is '' for an idea, `details` is null unless given
//   textOf(report)              the plain text of a report: the one string of the preview, Copy and Download. Every field of the report is in it
//   detailsOf({ version, build, ua, width, height, dpr, errors })   the technical details; the user agent itself is never kept
//   emailOk(s), reportName(now)
//   shownText(text, own)        an app message for the form: what is quoted in curly quotes goes (a theme's name), unless the text is one of `own`
//   createErrorLog({ origin, now })   { note({ error, message, filename }), list() }: the last 5 uncaught errors, in memory only
//   watchErrors(win)            a log that listens to the window's `error` and `unhandledrejection`
//
// An error's message can hold stored data: a browser quotes the JSON or the address it could not read, and names a property or an expression.
// Removing what looks like a value is not enough, so NOTHING is kept as it came: a message is kept only when the whole of it matches a known form
// (`keptMessage`), and any other becomes `message left out`. A new form needs, per engine, literals in the tests that show it cannot carry a value.
// What can remain is one word or dotted name without spaces, no part of it over 15 characters, where a browser names the property or the
// expression it stopped at. Frames are built anew from the lines of the two known forms that have an own address (this page's origin and `/`).

export const LIMITS = Object.freeze({ text: 5000, steps: 3000, email: 200, errors: 5, message: 500, frames: 6, frame: 300 });

// ---------- The report ----------

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** A field as the report holds it. With the `u` flag a surrogate pair is one code point, so the class finds only the unpaired ones. */
function field(value, max) {
  const text = (typeof value === 'string' ? value : '').replace(/\r\n?/g, '\n').trim().replace(/[\ud800-\udfff]/gu, '\ufffd');
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${/[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut}…`;
}

export function reportOf(fields, details = null) {
  const kind = fields?.kind === 'idea' ? 'idea' : 'problem';
  return {
    kind,
    text: field(fields?.text, LIMITS.text),
    steps: kind === 'problem' ? field(fields?.steps, LIMITS.steps) : '',
    email: field(fields?.email, LIMITS.email),
    details: details ?? null,
  };
}

export function textOf(report) {
  const idea = report.kind === 'idea';
  const blocks = [
    `Master Procrastinator feedback: ${idea ? 'an idea' : 'a problem'}`,
    `${idea ? 'The idea:' : 'What happened:'}\n${report.text || '(nothing written)'}`,
  ];
  if (report.steps) blocks.push(`Steps:\n${report.steps}`);
  blocks.push(`Email: ${report.email || 'none given'}`);
  const d = report.details;
  if (d) {
    const lines = ['Technical details:', `Build: ${d.build}`, `Browser: ${d.browser}`, `System: ${d.system}`, `Window: ${d.window}`,
      `Recent uncaught errors:${d.errors.length === 0 ? ' none' : ''}`];
    d.errors.forEach((e, i) => {
      lines.push(`${i + 1}. ${e.at} ${e.msg}${e.n > 1 ? ` (${e.n} times)` : ''}`);
      for (const frame of e.frames) lines.push(`   ${frame}`);
    });
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n');
}

/** The browser's name and major version (Folio's `fbBrowser`). */
function browserOf(ua) {
  const s = String(ua ?? '');
  for (const [re, name] of [[/Edg(?:e|A|iOS)?\/(\d+)/, 'Edge'], [/OPR\/(\d+)/, 'Opera'], [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
    [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'], [/(?:CriOS|Chrome)\/(\d+)/, 'Chrome'], [/Version\/(\d+)(?:\.\d+)*.*Safari\//, 'Safari']]) {
    const m = s.match(re);
    if (m) return `${name} ${m[1]}`;
  }
  return 'unknown';
}

/** The system's name (Folio's `fbSystem`). */
function systemOf(ua) {
  const s = String(ua ?? '');
  if (/Windows/.test(s)) return 'Windows';
  if (/Android/.test(s)) return 'Android';
  if (/iPhone|iPad|iPod/.test(s)) return 'iOS';
  if (/CrOS/.test(s)) return 'ChromeOS';
  if (/Mac OS X|Macintosh/.test(s)) return 'macOS';
  return /Linux|X11/.test(s) ? 'Linux' : 'unknown';
}

export function detailsOf({ version, build, ua, width, height, dpr, errors = [] }) {
  return {
    build: `${version} (${build})`,
    browser: browserOf(ua),
    system: systemOf(ua),
    window: `${width}×${height} at ${Math.round((dpr || 1) * 100) / 100}×`,
    errors: errors.slice(-LIMITS.errors),
  };
}

export function emailOk(s) {
  return !s || (typeof s === 'string' && s.length <= LIMITS.email && EMAIL.test(s));
}

const two = (n) => String(n).padStart(2, '0');

/** The file's name, with the local date. */
export function reportName(now) {
  const d = new Date(now);
  return `master-procrastinator-feedback-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.txt`;
}

/** From the first `“` to the last `”`, since a name can hold quotes itself; without a `”` after it, the rest of the text. */
export function shownText(text, own = []) {
  if (own.includes(text)) return text;
  const s = String(text);
  const from = s.indexOf('“');
  if (from === -1) return s;
  const to = s.lastIndexOf('”');
  return `${s.slice(0, from)}“…”${to > from ? s.slice(to + 1) : ''}`;
}

// ---------- An error's message: only a known form ----------

const LEFT_OUT = 'message left out';
const NOT_AN_ERROR = 'A value that is not an error was thrown';

const EXPR = String.raw`[\w$.[\]()]{1,60}`;
const KEY = String.raw`['"][\w$]{1,40}['"]`;
const NOT_A = '(?:a function|a constructor|defined|iterable|an object)';

/** Form 1: the message is about JSON or a bad address, whatever else it says; a sentence of our own stands for the whole of it. */
const ABOUT = Object.freeze([
  [/\bJSON\b/, 'JSON that could not be read'],
  [/valid URL|as a URL|Invalid URL/i, 'not a valid URL'],
]);

/** Form 3: fixed sentences, kept whole. */
const FIXED = Object.freeze([
  'Assignment to constant variable.', 'Maximum call stack size exceeded', 'Maximum call stack size exceeded.', 'too much recursion', 'Failed to fetch',
  'Load failed', 'NetworkError when attempting to fetch resource.',
]);

/** Form 4: what stands before the colon is kept; what follows can be a value. The last is Firefox's, the one of them that `coded` runs over. */
const CUT = Object.freeze([
  { re: /^(Failed to execute '\w{1,40}' on '\w{1,40}'): /, coded: false },
  { re: /^(Failed to construct '\w{1,40}'): /, coded: false },
  { re: /^([A-Z][A-Za-z]{1,40}\.[a-z][A-Za-z]{1,40}): /, coded: true },
]);

/** Form 2: what a browser says of the expression or the property it stopped at. WebKit's ` (In '…` after the first one goes. */
const WEBKIT_IN = new RegExp(`^(${EXPR} is not ${NOT_A})\\.? \\(In '`);
const FORMS = Object.freeze([
  new RegExp(`^${EXPR} is not ${NOT_A}\\.?$`),
  new RegExp(`^${EXPR} is (?:undefined|null)$`),
  new RegExp(`^Cannot (?:read|set) properties of (?:undefined|null) \\((?:reading|setting) ${KEY}\\)$`),
  new RegExp(`^can't access property ${KEY}(?:, ${EXPR} is| of) (?:undefined|null)$`),
  new RegExp(`^(?:undefined|null) is not (?:an object|a function) \\(evaluating '${EXPR}'\\)$`),
  new RegExp(`^Cannot access ${KEY} before initialization$`),
  new RegExp(`^can't access lexical declaration ${KEY} before initialization$`),
]);

/** Form 5: the app's own `<function>: <rest>`, kept only when the function is one of the error's own frames. */
const APP = /^([a-z][A-Za-z0-9]{0,40}): [\w ,.#'"()[\]-]{1,200}$/;

/** What a frame puts before a function's name (V8, WebKit; `async*` is Firefox's): no function, so it vouches for no message. */
const QUALIFIER = /^(?:async |new |get |set |async\*)/;

/** A token, a file id or a topic can be letters only, so every long run goes; a long function name goes with it (the frames still name it). */
const coded = (s) => s.replace(/[A-Za-z0-9_-]{16,}/g, '[code]');

function keptMessage(raw, frames) {
  const message = raw.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ');
  const about = ABOUT.find(([re]) => re.test(message));
  if (about) return about[1];
  if (FIXED.includes(message)) return message;
  for (const form of CUT) {
    const m = form.re.exec(message);
    if (m) return form.coded ? coded(m[1]) : m[1];
  }
  const webkit = WEBKIT_IN.exec(message);
  if (webkit) return coded(webkit[1]);
  if (FORMS.some((re) => re.test(message))) return coded(message);
  const app = APP.exec(message);
  if (app && frames.some((f) => f.name.replace(QUALIFIER, '').split(/[ ./<*#]/).includes(app[1]))) return coded(message);
  return LEFT_OUT;
}

// ---------- Frames ----------

const V8_LINE = /^\s*at (?:(.*?) \(|async )?(\S+?):(\d+):(\d+)\)?\s*$/;
const AT_SIGN_LINE = /^([^@]*)@(\S+?):(\d+):(\d+)$/; // Firefox and WebKit
const ADDRESS = /^[a-z][a-z0-9+.-]*:/i;
const FUNCTION_NAME = /^(?:async |new |get |set )?[\w$.#<>/*]{1,60}$/;
const PATH = /^[\w@./-]{1,120}$/;
const STACK_LINES = 60;
const LINE_MAX = 1000; // no frame of the app is longer; a longer line is not read

/** A stack that starts with the error's message loses it first, so that no line of a value is read as a frame. */
function withoutHead(stack, message) {
  if (!message) return stack;
  const i = stack.indexOf(message);
  return i !== -1 && /^(?:[^\n]{0,80}: )?$/.test(stack.slice(0, i)) ? stack.slice(i + message.length) : stack;
}

/**
 * { own, first }: the frames with an own address, and whether the first frame with any address is one of them (null when none has one). A line that
 * the message holds is no frame: a browser can word the stack's head unlike the message (Chromium's `Failed to ...: `), so `withoutHead` can miss it.
 */
function readStack(stack, origin, message) {
  const own = [];
  let first = null;
  for (const line of stack.split('\n', STACK_LINES)) {
    if (line.length > LINE_MAX || message.includes(line.trim())) continue;
    const m = V8_LINE.exec(line) ?? AT_SIGN_LINE.exec(line);
    if (m === null || !ADDRESS.test(m[2])) continue;
    const ours = m[2].startsWith(`${origin}/`);
    first ??= ours;
    if (!ours) continue;
    const path = m[2].slice(origin.length + 1).replace(/[?#].*$/, ''); // the folders stay, the host and the query go
    const name = (m[1] ?? '').replace(/ \[as .*\]$/, ''); // ` [as …]` is a property's name
    own.push({ name: FUNCTION_NAME.test(name) ? name : '', at: `${PATH.test(path) ? path : 'page'}:${m[3]}:${m[4]}` });
  }
  return { own, first };
}

const frameText = (f) => (f.name ? `at ${f.name} (${f.at})` : `at ${f.at}`).slice(0, LIMITS.frame);

// ---------- The log ----------

const HARMLESS = /ResizeObserver loop|^Script error\.?$|^(?:Uncaught (?:\(in promise\) )?)?AbortError\b/;
const BUILT_IN = Object.freeze(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError', 'EvalError', 'AggregateError', 'InternalError']);
const N_MAX = 1e6; // the most that `validate()` keeps

/** A value's property when it is a string, else null; a getter that throws is no string. */
function stringOf(value, key) {
  try {
    const v = value[key];
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** Without an error object there is only the event's message; its name is taken only when it is a built-in one, so none can come from data. */
function fromEventMessage(message) {
  const text = message.replace(/^Uncaught /, '');
  const m = /^([A-Z][A-Za-z]{0,39}): /.exec(text);
  const name = m && BUILT_IN.includes(m[1]) ? m[1] : 'Error';
  return `${name}: ${keptMessage(m ? text.slice(m[0].length) : text, [])}`;
}

export function createErrorLog({ origin, now = () => Date.now() } = {}) {
  if (typeof origin !== 'string' || origin === '') throw new TypeError('createErrorLog: origin must be a string');
  const entries = [];

  function add(msg, frames) {
    const d = new Date(now());
    const at = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
    const last = entries[entries.length - 1];
    if (last && last.msg === msg && last.frames[0] === frames[0]) {
      last.n = Math.min(last.n + 1, N_MAX);
      last.at = at;
      return;
    }
    entries.push({ at, kind: 'uncaught', msg, frames, n: 1 });
    if (entries.length > LIMITS.errors) entries.shift();
  }

  return {
    note(input) {
      try { // the whole of it: a recorder that throws would record itself
        const { error, message, filename } = input;
        const thrown = error !== undefined && error !== null;
        const name = thrown ? stringOf(error, 'name') : null;
        const text = thrown ? stringOf(error, 'message') : null;
        const isError = name !== null && text !== null;
        const event = typeof message === 'string' ? message : '';
        if (name === 'AbortError' || HARMLESS.test(event) || (text !== null && HARMLESS.test(text))) return;
        const { own, first } = readStack(isError ? withoutHead(stringOf(error, 'stack') ?? '', text) : '', origin, isError ? text : '');
        // from elsewhere (a browser extension): the first frame with an address decides, without one the event's file
        if (first === false || (first === null && typeof filename === 'string' && filename !== '' && !filename.startsWith(`${origin}/`))) return;
        let msg = NOT_AN_ERROR;
        if (isError) msg = `${/^[A-Z][A-Za-z]{0,39}$/.test(name) ? name : 'Error'}: ${keptMessage(text, own)}`;
        else if (!thrown && event !== '') msg = fromEventMessage(event);
        add(msg.slice(0, LIMITS.message), own.slice(0, LIMITS.frames).map(frameText));
      } catch {
        // nothing is noted
      }
    },
    /** Frozen copies, oldest first, each the entry `validate()` gives back. */
    list: () => entries.map((e) => Object.freeze({ ...e, frames: Object.freeze([...e.frames]) })),
  };
}

export function watchErrors(win) {
  const log = createErrorLog({ origin: win.location.origin });
  win.addEventListener('error', (e) => log.note({ error: e.error, message: e.message, filename: e.filename }));
  win.addEventListener('unhandledrejection', (e) => log.note({ error: e.reason }));
  return log;
}
