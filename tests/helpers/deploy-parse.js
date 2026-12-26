// Small parsers for the deploy files (v1.1.6, brief "Tests > Deploy"): a Dockerfile, a .dockerignore, the YAML subset
// that deploy/docker-compose.mp.yml uses, and (v1.8.3) deploy/.env with the one interpolation form the compose file uses. Each REFUSES (throws DeployParseError) what it does not know, so a file that grows
// a construct the tests can't read fails loudly instead of passing by being read as empty. Node only, no dependencies, no
// side effects when imported. tests/unit/deploy-parse.test.js tests the parsers themselves on planted inputs.
//
//   parseDockerfile(text)            -> [{ op: 'COPY', args: 'js /app/js', line: 24, opRaw: 'COPY' }]  (continuations joined,
//                                       comments and blank lines dropped, op upper-cased)
//   jsonForm(args)                   -> ['node', 'server/mp-server.mjs'], or null for shell form (or any non-array)
//   parseCopy(args)                  -> { flags: ['--chown=1:1'], sources: [...], dest, json }
//   parseEnv(args)                   -> [{ name, value }]
//   parseDockerignore(text)          -> [{ negate, pattern, line }]
//   dockerignoreIncludes(rules, rel) -> boolean: is this context path sent to the build?  (last matching rule wins; a rule
//                                       that matches a parent folder matches everything under it, as Docker's does)
//   contextFiles(rules, files)       -> the files of `files` that the build context holds
//   parseYaml(text)                  -> plain objects, arrays and scalars
//   parseDotenv(text)                -> { NAME: 'value' }, from NAME=value and NAME='value' lines, read as Compose reads them
//   interpolate(value, env)          -> the value with ${NAME:-default} resolved from `env`; a value without "$" is itself
//
// The readers at the end (readDockerfile, readDockerignore, readCompose) read the real files of a checkout and fail when a
// parser read nothing: every deploy test goes through them, so "no FROM, COPY and CMD found" can never pass as "all fine".

import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './paths.js';

export class DeployParseError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = 'DeployParseError';
    this.line = line ?? null;
  }
}

// --- Dockerfile ---------------------------------------------------------------------------------------------------------

const INSTRUCTIONS = new Set([
  'FROM', 'RUN', 'CMD', 'LABEL', 'MAINTAINER', 'EXPOSE', 'ENV', 'ADD', 'COPY', 'ENTRYPOINT', 'VOLUME', 'USER', 'WORKDIR',
  'ARG', 'ONBUILD', 'STOPSIGNAL', 'HEALTHCHECK', 'SHELL',
]);

export function parseDockerfile(text) {
  if (typeof text !== 'string') throw new DeployParseError('the Dockerfile text is not a string');
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const out = [];
  let current = null; // { op, opRaw, parts, line }
  let seenInstruction = false;
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const trimmed = lines[i].trim();
    if (trimmed === '' || trimmed.startsWith('#')) {
      if (!seenInstruction && /^#\s*(syntax|escape|check)\s*=/i.test(trimmed)) {
        throw new DeployParseError('a parser directive changes how the file is read, and this parser does not know it', lineNo);
      }
      continue; // a comment or an empty line, also inside a continuation (Docker drops both there)
    }
    if (current === null) {
      const m = /^([A-Za-z]+)(?:\s+(.*))?$/.exec(trimmed);
      if (!m) throw new DeployParseError(`cannot read this line as an instruction: ${JSON.stringify(trimmed.slice(0, 60))}`, lineNo);
      const op = m[1].toUpperCase();
      if (!INSTRUCTIONS.has(op)) throw new DeployParseError(`unknown instruction ${JSON.stringify(m[1])}`, lineNo);
      current = { op, opRaw: m[1], parts: [], line: lineNo };
      seenInstruction = true;
      lines[i] = m[2] ?? '';
    }
    let piece = lines[i].trim();
    const continues = piece.endsWith('\\');
    if (continues) piece = piece.slice(0, -1).trimEnd();
    if (piece !== '') current.parts.push(piece);
    if (!continues) {
      const args = current.parts.join(' ');
      if (/<<-?\s*["']?[A-Za-z_]/.test(args) && ['RUN', 'COPY', 'ADD'].includes(current.op)) {
        throw new DeployParseError('a here-document is not supported by this parser', current.line);
      }
      out.push({ op: current.op, opRaw: current.opRaw, args, line: current.line });
      current = null;
    }
  }
  if (current !== null) throw new DeployParseError('the file ends inside a continued instruction', current.line);
  return out;
}

/** The array of an exec-form argument list (`["node", "x.mjs"]`), or null: shell form, or anything that isn't one. */
export function jsonForm(args) {
  const s = String(args).trim();
  if (!s.startsWith('[')) return null;
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
  } catch {
    return null; // Docker reads an invalid array as shell form
  }
}

/** COPY / ADD arguments: leading --flags, then sources and one destination (exec form is read too). */
export function parseCopy(args) {
  const json = jsonForm(args);
  let tokens;
  let flags = [];
  if (json) tokens = json;
  else {
    tokens = String(args).trim().split(/\s+/).filter(Boolean);
    while (tokens.length && tokens[0].startsWith('--')) flags.push(tokens.shift());
    if (tokens.some((t) => /["'$]/.test(t))) throw new DeployParseError(`COPY arguments with quotes or variables are not supported: ${args}`);
  }
  if (tokens.length < 2) throw new DeployParseError(`COPY needs a source and a destination: ${args}`);
  return { flags, sources: tokens.slice(0, -1), dest: tokens[tokens.length - 1], json: json !== null };
}

/** ENV arguments: `A=1 B=2`, or the old `A value`. Values are read as written (no quotes, no expansion). */
export function parseEnv(args) {
  const tokens = String(args).trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) throw new DeployParseError('ENV with no arguments');
  if (!tokens[0].includes('=')) return [{ name: tokens[0], value: tokens.slice(1).join(' ') }];
  return tokens.map((t) => {
    const eq = t.indexOf('=');
    if (eq <= 0) throw new DeployParseError(`ENV word without a name or an "=": ${JSON.stringify(t)}`);
    return { name: t.slice(0, eq), value: t.slice(eq + 1) };
  });
}

/** ARG arguments: `NAME` or `NAME=default` (one per instruction is all this parser reads). */
export function parseArg(args) {
  const tokens = String(args).trim().split(/\s+/).filter(Boolean);
  return tokens.map((t) => ({ name: t.split('=')[0], value: t.includes('=') ? t.slice(t.indexOf('=') + 1) : null }));
}

// --- .dockerignore ------------------------------------------------------------------------------------------------------

export function parseDockerignore(text) {
  if (typeof text !== 'string') throw new DeployParseError('the .dockerignore text is not a string');
  const rules = [];
  text.replace(/^﻿/, '').split(/\r?\n/).forEach((raw, i) => {
    const t = raw.trim();
    if (t === '' || t.startsWith('#')) return;
    const negate = t.startsWith('!');
    const pattern = (negate ? t.slice(1) : t).trim();
    if (pattern === '') throw new DeployParseError('a "!" with no pattern', i + 1);
    if (/[[\\]/.test(pattern)) throw new DeployParseError(`pattern ${JSON.stringify(pattern)} uses a construct this parser does not know`, i + 1);
    rules.push({ negate, pattern, line: i + 1 });
  });
  return rules;
}

function patternRegExp(pattern) {
  const clean = pattern.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\/\.\//g, '/');
  let re = '';
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (c === '*' && clean[i + 1] === '*') {
      re += '.*';
      i++;
      if (clean[i + 1] === '/') i++;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** Is the context path (root-relative, "/" separators) sent to the build? Docker's rule: the last matching pattern wins, and a
 *  pattern that matches a folder matches everything under it. */
export function dockerignoreIncludes(rules, relPath) {
  const parts = relPath.split('/');
  const prefixes = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
  let included = true;
  for (const rule of rules) {
    const re = patternRegExp(rule.pattern);
    if (prefixes.some((p) => re.test(p))) included = rule.negate;
  }
  return included;
}

export function contextFiles(rules, files) {
  return files.filter((f) => dockerignoreIncludes(rules, f));
}

// --- the YAML subset ----------------------------------------------------------------------------------------------------
// Block mappings and sequences (indented with spaces, a sequence under its key indented further), scalars (plain, "double",
// 'single'), flow sequences of scalars and flow mappings of scalars, each on ONE line, comments, blank lines. Refused: tabs,
// documents, anchors, aliases, tags, block scalars, multi-line scalars or flow collections, merge keys, complex keys, duplicate
// keys, a sequence at its key's own indent, and the YAML 1.1 words (yes, no, on, off) that readers disagree about.

const AMBIGUOUS = /^(y|n|yes|no|on|off)$/i;
const FORBIDDEN_START = /^[&*!|>%@`?]/;

function resolveScalar(text, lineNo) {
  const s = text.trim();
  if (s === '') return null;
  if (FORBIDDEN_START.test(s)) throw new DeployParseError(`a value starting with ${JSON.stringify(s[0])} is a YAML construct this parser refuses`, lineNo);
  if (AMBIGUOUS.test(s)) throw new DeployParseError(`${JSON.stringify(s)} is read differently by YAML 1.1 and 1.2: quote it`, lineNo);
  if (/^(true|false)$/i.test(s)) {
    if (s !== 'true' && s !== 'false') throw new DeployParseError(`write ${JSON.stringify(s)} as true or false`, lineNo);
    return s === 'true';
  }
  if (s === 'null' || s === '~') return null;
  if (/^-?0\d/.test(s)) throw new DeployParseError(`${JSON.stringify(s)} looks like an octal number: quote it`, lineNo);
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^-?\d+\.\d+$/.test(s)) return Number(s);
  if (/:\s/.test(s) || s.endsWith(':')) throw new DeployParseError(`a plain value that holds ": " is a nested mapping, which is refused here`, lineNo);
  return s;
}

/** A quoted scalar at the start of `s`: { value, rest } with rest the text after the closing quote. */
function readQuoted(s, lineNo) {
  const q = s[0];
  let i = 1;
  for (; i < s.length; i++) {
    if (q === '"' && s[i] === '\\') {
      i++;
      continue;
    }
    if (s[i] === q) {
      if (q === "'" && s[i + 1] === "'") {
        i++;
        continue;
      }
      break;
    }
  }
  if (i >= s.length) throw new DeployParseError('a quoted value that does not end on its line', lineNo);
  const body = s.slice(0, i + 1);
  let value;
  if (q === '"') {
    try {
      value = JSON.parse(body);
    } catch {
      throw new DeployParseError(`a double-quoted value with an escape this parser does not know: ${body.slice(0, 40)}`, lineNo);
    }
  } else value = body.slice(1, -1).replace(/''/g, "'");
  return { value, rest: s.slice(i + 1) };
}

function onlyComment(rest, lineNo) {
  const r = rest.trim();
  if (r !== '' && !/^\s+#/.test(rest)) {
    throw new DeployParseError(`unexpected text after a value: ${JSON.stringify(r.slice(0, 40))}`, lineNo);
  }
}

function splitFlag(inner, lineNo) {
  // Items of a flow collection body (without its brackets), split on commas outside quotes.
  const items = [];
  let i = 0;
  while (i <= inner.length) {
    while (inner[i] === ' ') i++;
    if (i >= inner.length) break;
    let item;
    if (inner[i] === '"' || inner[i] === "'") {
      const { value, rest } = readQuoted(inner.slice(i), lineNo);
      const consumed = inner.length - i - rest.length;
      item = { quoted: true, value };
      i += consumed;
      while (inner[i] === ' ') i++;
      if (i < inner.length && inner[i] !== ',') {
        // a flow mapping entry: key quoted? not supported
        throw new DeployParseError('text after a quoted item in a flow collection', lineNo);
      }
    } else {
      let j = i;
      while (j < inner.length && inner[j] !== ',') j++;
      item = { quoted: false, value: inner.slice(i, j).trim() };
      i = j;
    }
    items.push(item);
    if (inner[i] === ',') i++;
    else break;
  }
  return items;
}

function parseFlow(s, lineNo) {
  const open = s[0];
  const closeChar = open === '[' ? ']' : '}';
  // Find the matching close outside quotes.
  let i = 1;
  while (i < s.length) {
    if (s[i] === '"' || s[i] === "'") {
      const { rest } = readQuoted(s.slice(i), lineNo);
      i = s.length - rest.length;
      continue;
    }
    if (s[i] === '[' || s[i] === '{') throw new DeployParseError('a nested flow collection is refused', lineNo);
    if (s[i] === closeChar) break;
    i++;
  }
  if (i >= s.length) throw new DeployParseError('a flow collection that does not end on its line', lineNo);
  onlyComment(s.slice(i + 1), lineNo);
  const items = splitFlag(s.slice(1, i), lineNo);
  if (open === '[') return items.map((it) => (it.quoted ? it.value : resolveScalar(it.value, lineNo)));
  const obj = {};
  for (const it of items) {
    if (it.quoted) throw new DeployParseError('a quoted key in a flow mapping is refused', lineNo);
    const m = /^([A-Za-z_][\w.-]*):(?:\s+(.*))?$/.exec(it.value);
    if (!m) throw new DeployParseError(`cannot read a flow mapping entry: ${JSON.stringify(it.value.slice(0, 40))}`, lineNo);
    setKey(obj, m[1], resolveScalar(m[2] ?? '', lineNo), lineNo);
  }
  return obj;
}

function setKey(obj, key, value, lineNo) {
  if (key === '__proto__' || key === '<<') throw new DeployParseError(`the key ${JSON.stringify(key)} is refused`, lineNo);
  if (Object.prototype.hasOwnProperty.call(obj, key)) throw new DeployParseError(`duplicate key ${JSON.stringify(key)}`, lineNo);
  obj[key] = value;
}

function parseValue(text, lineNo) {
  const s = text.replace(/^\s+/, '');
  if (s === '' || s.startsWith('#')) return undefined; // no inline value: a block follows, or null
  if (s[0] === '"' || s[0] === "'") {
    const { value, rest } = readQuoted(s, lineNo);
    onlyComment(rest, lineNo);
    return value;
  }
  if (s[0] === '[' || s[0] === '{') return parseFlow(s, lineNo);
  const hash = s.search(/\s#/);
  return resolveScalar(hash === -1 ? s : s.slice(0, hash), lineNo);
}

export function parseYaml(text) {
  if (typeof text !== 'string') throw new DeployParseError('the YAML text is not a string');
  const rows = [];
  text.replace(/^﻿/, '').split('\n').forEach((raw, i) => {
    const lineNo = i + 1;
    const line = raw.replace(/\r$/, '').trimEnd();
    if (line.trim() === '' || line.trim().startsWith('#')) return;
    if (/^\s*\t/.test(line) || /^ *\t/.test(line)) throw new DeployParseError('a tab in the indentation', lineNo);
    if (/^(---|\.\.\.)/.test(line)) throw new DeployParseError('a document marker is refused', lineNo);
    const indent = line.length - line.trimStart().length;
    rows.push({ indent, content: line.trimStart(), line: lineNo });
  });
  if (rows.length === 0) throw new DeployParseError('the YAML holds no data');
  let pos = 0;

  const isItem = (c) => c === '-' || c.startsWith('- ');

  function parseBlock(indent) {
    const row = rows[pos];
    if (row.indent !== indent) throw new DeployParseError('bad indentation', row.line);
    return isItem(row.content) ? parseSeq(indent) : parseMap(indent);
  }

  function parseMap(indent) {
    const obj = {};
    while (pos < rows.length && rows[pos].indent >= indent) {
      const row = rows[pos];
      if (row.indent !== indent) throw new DeployParseError('bad indentation', row.line);
      if (isItem(row.content)) throw new DeployParseError('a sequence item where a key was expected (a sequence must be indented under its key)', row.line);
      const m = /^([A-Za-z_][\w.-]*):(?:\s+(.*))?$/.exec(row.content);
      if (!m) throw new DeployParseError(`cannot read this line as "key: value": ${JSON.stringify(row.content.slice(0, 50))}`, row.line);
      pos++;
      const inline = parseValue(m[2] ?? '', row.line);
      if (inline !== undefined) {
        setKey(obj, m[1], inline, row.line);
      } else if (pos < rows.length && rows[pos].indent > indent) {
        setKey(obj, m[1], parseBlock(rows[pos].indent), row.line);
      } else {
        setKey(obj, m[1], null, row.line);
      }
    }
    return obj;
  }

  function parseSeq(indent) {
    const arr = [];
    while (pos < rows.length && rows[pos].indent >= indent) {
      const row = rows[pos];
      if (row.indent !== indent) throw new DeployParseError('bad indentation', row.line);
      if (!isItem(row.content)) throw new DeployParseError('a key where a sequence item was expected', row.line);
      const afterDash = row.content.slice(1);
      const body = afterDash.replace(/^\s+/, '');
      if (body === '' || body.startsWith('#')) {
        pos++;
        if (pos < rows.length && rows[pos].indent > indent) arr.push(parseBlock(rows[pos].indent));
        else arr.push(null);
        continue;
      }
      if (isItem(body)) throw new DeployParseError('a nested sequence on one line is refused', row.line);
      const offset = 1 + (afterDash.length - body.length);
      if (/^[A-Za-z_][\w.-]*:(\s|$)/.test(body)) {
        // a mapping item: its keys line up at the column of the first key
        rows[pos] = { indent: indent + offset, content: body, line: row.line };
        arr.push(parseMap(indent + offset));
      } else {
        pos++;
        const v = parseValue(body, row.line);
        arr.push(v === undefined ? null : v);
      }
    }
    return arr;
  }

  const result = parseBlock(rows[0].indent);
  if (pos < rows.length) throw new DeployParseError('unexpected content after the data', rows[pos].line);
  return result;
}

// --- deploy/.env and Compose's interpolation ----------------------------------------------------------------------------
// Only what a .env of this project needs. Compose ends an unquoted value at some "#" and expands "$" in it, and reads
// double quotes and `export` by rules of their own, so all of those are refused here instead of guessed at.

const DOTENV_LINE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;
const INTERPOLATION = /^\$\{([A-Za-z_][A-Za-z0-9_]*):-([^${}]*)\}$/;

export function parseDotenv(text) {
  if (typeof text !== 'string') throw new DeployParseError('the .env text is not a string');
  const out = {};
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
    const lineNo = i + 1;
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const m = DOTENV_LINE.exec(line);
    if (!m) throw new DeployParseError('not a NAME=value line', lineNo);
    const [, name, rest] = m;
    let value = rest;
    if (rest.startsWith("'")) {
      if (rest.length < 2 || rest.indexOf("'", 1) !== rest.length - 1 || rest.includes('\\')) {
        throw new DeployParseError(`${name}: a single-quoted value this parser does not know`, lineNo);
      }
      value = rest.slice(1, -1);
    } else if (/^\s|[#$]/.test(rest)) {
      throw new DeployParseError(`${name}: an unquoted value that starts with a space, or holds "#" or "$"`, lineNo);
    }
    if (value.includes('"')) throw new DeployParseError(`${name}: a double quote`, lineNo);
    setKey(out, name, value, lineNo);
  });
  return out;
}

/** `value` as Compose would give it to the container, for `${NAME:-default}` (unset or empty gives the default) only. */
export function interpolate(value, env) {
  if (typeof value !== 'string') throw new DeployParseError('the value to interpolate is not a string');
  if (!value.includes('$')) return value;
  const m = INTERPOLATION.exec(value);
  if (!m) throw new DeployParseError(`only \${NAME:-default} is read: ${JSON.stringify(value.slice(0, 60))}`);
  const set = Object.hasOwn(env, m[1]) ? env[m[1]] : '';
  return set === '' ? m[2] : set;
}

// --- the real files -----------------------------------------------------------------------------------------------------

/** deploy/Dockerfile of `root` (default this checkout), parsed. Throws if it holds no FROM, COPY or CMD (a parser that read nothing). */
export function readDockerfile(root = REPO_ROOT) {
  const instructions = parseDockerfile(fs.readFileSync(path.join(root, 'deploy', 'Dockerfile'), 'utf8'));
  for (const op of ['FROM', 'COPY', 'CMD']) {
    if (!instructions.some((i) => i.op === op)) throw new DeployParseError(`the parser read no ${op} instruction from deploy/Dockerfile`);
  }
  return instructions;
}

/** .dockerignore of `root`: { text, rules }. Throws if it holds no rule. */
export function readDockerignore(root = REPO_ROOT) {
  const text = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8');
  const rules = parseDockerignore(text);
  if (rules.length === 0) throw new DeployParseError('the parser read no rule from .dockerignore');
  return { text, rules };
}

/** deploy/docker-compose.mp.yml of `root`: { text, doc }. */
export function readCompose(root = REPO_ROOT) {
  const text = fs.readFileSync(path.join(root, 'deploy', 'docker-compose.mp.yml'), 'utf8');
  return { text, doc: parseYaml(text) };
}
