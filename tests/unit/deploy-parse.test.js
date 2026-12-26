// The deploy parsers (tests/helpers/deploy-parse.js) on planted inputs: what they read, and what they refuse. The deploy
// tests lean on them, so a parser that reads nothing or reads the wrong thing would make those tests pass for no reason.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  DeployParseError,
  contextFiles,
  dockerignoreIncludes,
  interpolate,
  jsonForm,
  parseArg,
  parseCopy,
  parseDockerfile,
  parseDockerignore,
  parseDotenv,
  parseEnv,
  parseYaml,
} from '../helpers/deploy-parse.js';

const refuses = (fn, pattern) => assert.throws(fn, (err) => err instanceof DeployParseError && (pattern ? pattern.test(err.message) : true));

describe('parseDockerfile', () => {
  test('instructions, upper-cased, with continuations joined and comments and blank lines dropped', () => {
    const got = parseDockerfile(
      ['# top comment', '', 'from node:24-slim', 'RUN a \\', '    # a comment inside the continuation', '    && b \\', '', '    && c', '  copy   x   /y', 'CMD ["node", "x.mjs"]'].join('\n'),
    );
    assert.deepEqual(
      got.map((i) => [i.op, i.args, i.line]),
      [['FROM', 'node:24-slim', 3], ['RUN', 'a && b && c', 4], ['COPY', 'x   /y', 9], ['CMD', '["node", "x.mjs"]', 10]],
    );
    assert.equal(got[0].opRaw, 'from');
  });
  test('CRLF text is read like LF text', () => {
    assert.deepEqual(parseDockerfile('FROM a\r\nCMD ["x"]\r\n').map((i) => i.op), ['FROM', 'CMD']);
  });
  test('refuses an unknown instruction, a parser directive, a here-document, a line that is no instruction, and a file that ends in a continuation', () => {
    refuses(() => parseDockerfile('FROM a\nFORM b'), /unknown instruction/);
    refuses(() => parseDockerfile('# syntax=docker/dockerfile:1\nFROM a'), /parser directive/);
    refuses(() => parseDockerfile('# escape=`\nFROM a'), /parser directive/);
    refuses(() => parseDockerfile('FROM a\nRUN <<EOF\necho\nEOF'), /here-document/);
    refuses(() => parseDockerfile('FROM a\n= nonsense'), /cannot read/);
    refuses(() => parseDockerfile('FROM a\nRUN x \\\n'), /ends inside a continued instruction/);
  });
  test('a comment that looks like a directive after the first instruction is only a comment', () => {
    assert.equal(parseDockerfile('FROM a\n# syntax=whatever\nCMD ["x"]').length, 2);
  });
  test('an empty file reads as no instructions (the deploy tests assert that they found a FROM)', () => {
    assert.deepEqual(parseDockerfile('# only a comment\n'), []);
  });
});

describe('jsonForm, parseCopy, parseEnv, parseArg', () => {
  test('jsonForm: an array of strings is exec form; shell form, a broken array and a non-string element are null', () => {
    assert.deepEqual(jsonForm('["node", "server/mp-server.mjs"]'), ['node', 'server/mp-server.mjs']);
    assert.deepEqual(jsonForm('[]'), []);
    assert.equal(jsonForm('node server/mp-server.mjs'), null);
    assert.equal(jsonForm('["node", server/mp-server.mjs]'), null);
    assert.equal(jsonForm('["node", 1]'), null);
  });
  test('parseCopy: flags, sources and the destination; exec form too', () => {
    assert.deepEqual(parseCopy('index.html ABOUT.md /app/'), { flags: [], sources: ['index.html', 'ABOUT.md'], dest: '/app/', json: false });
    assert.deepEqual(parseCopy('--chown=1000:1000 js /app/js'), { flags: ['--chown=1000:1000'], sources: ['js'], dest: '/app/js', json: false });
    assert.deepEqual(parseCopy('["a b", "/x"]'), { flags: [], sources: ['a b'], dest: '/x', json: true });
    refuses(() => parseCopy('onlyone'), /needs a source and a destination/);
    refuses(() => parseCopy('"quoted" /x'), /quotes or variables/);
    refuses(() => parseCopy('$SRC /x'), /quotes or variables/);
  });
  test('parseEnv reads key=value pairs and the old key value form; a word without a name is refused', () => {
    assert.deepEqual(parseEnv('HOST=0.0.0.0 PORT=8080'), [{ name: 'HOST', value: '0.0.0.0' }, { name: 'PORT', value: '8080' }]);
    assert.deepEqual(parseEnv('HOST 0.0.0.0'), [{ name: 'HOST', value: '0.0.0.0' }]);
    refuses(() => parseEnv('A=1 =2'), /without a name/);
    refuses(() => parseEnv(''), /no arguments/);
  });
  test('parseArg', () => {
    assert.deepEqual(parseArg('TOKEN=abc OTHER'), [{ name: 'TOKEN', value: 'abc' }, { name: 'OTHER', value: null }]);
  });
});

describe('.dockerignore', () => {
  const rules = parseDockerignore('*\n# a comment\n\n!server\n!index.html\n!js\n');
  test('parseDockerignore keeps the order, the negation and the line number, and drops comments and blank lines', () => {
    assert.deepEqual(rules.map((r) => [r.negate, r.pattern, r.line]), [[false, '*', 1], [true, 'server', 4], [true, 'index.html', 5], [true, 'js', 6]]);
  });
  test('the last matching rule wins, and a folder rule covers everything under it', () => {
    assert.equal(dockerignoreIncludes(rules, 'server/lib/x.mjs'), true);
    assert.equal(dockerignoreIncludes(rules, 'js/sub/app.js'), true);
    assert.equal(dockerignoreIncludes(rules, 'index.html'), true);
    assert.equal(dockerignoreIncludes(rules, 'package.json'), false);
    assert.equal(dockerignoreIncludes(rules, 'tests/unit/a.js'), false);
    assert.equal(dockerignoreIncludes(rules, 'docs/a.md'), false);
    assert.equal(dockerignoreIncludes(rules, '.git/HEAD'), false);
  });
  test('without the leading "*" everything stays in; a later exclude removes it again', () => {
    assert.equal(dockerignoreIncludes(parseDockerignore('!js\n'), 'package.json'), true);
    assert.equal(dockerignoreIncludes(parseDockerignore('!js\njs/vendor\n'), 'js/vendor/x.js'), false);
    assert.equal(dockerignoreIncludes(parseDockerignore('*.md\n'), 'a.md'), false);
    assert.equal(dockerignoreIncludes(parseDockerignore('*.md\n'), 'docs/a.md'), true, '"*.md" does not reach into folders, as in Docker');
    assert.equal(dockerignoreIncludes(parseDockerignore('**/*.md\n'), 'docs/deep/a.md'), false);
  });
  test('contextFiles filters a list', () => {
    assert.deepEqual(contextFiles(rules, ['server/a.mjs', 'package.json', 'js/a.js']), ['server/a.mjs', 'js/a.js']);
  });
  test('refuses a bare "!" and the bracket and escape constructs it does not know', () => {
    refuses(() => parseDockerignore('!\n'), /no pattern/);
    refuses(() => parseDockerignore('[ab]\n'), /does not know/);
    refuses(() => parseDockerignore('a\\b\n'), /does not know/);
  });
});

describe('parseYaml', () => {
  const doc = [
    '# a comment',
    'name: mp',
    'services:',
    '  mp:',
    '    build:',
    '      context: ..   # trailing comment',
    '    init: true',
    '    count: 3',
    '    empty:',
    '    user: "1000:1000"',
    "    single: 'it''s'",
    '    environment:',
    '      HOST: 0.0.0.0',
    '      CSP_MODE: ${CSP_MODE:-}',
    '    tmpfs: [/tmp:size=16m]',
    '    ports: ["172.18.0.1:8385:8080"]',
    '    cap_drop:',
    '      - ALL',
    '    volumes:',
    '      - type: bind',
    '        source: ${MP_DATA_DIR:-./data}',
    '        bind: { create_host_path: false }',
    '    healthcheck:',
    '      test: ["CMD", "node", "-e", "fetch(\'http://127.0.0.1:8080/\').then((r) => process.exit(r.ok ? 0 : 1))"]',
  ].join('\n');
  test('reads the shapes the compose file uses', () => {
    const got = parseYaml(doc);
    assert.deepEqual(Object.keys(got), ['name', 'services']);
    const mp = got.services.mp;
    assert.deepEqual(mp.build, { context: '..' });
    assert.equal(mp.init, true);
    assert.equal(mp.count, 3);
    assert.equal(mp.empty, null);
    assert.equal(mp.user, '1000:1000');
    assert.equal(mp.single, "it's");
    assert.deepEqual(mp.environment, { HOST: '0.0.0.0', CSP_MODE: '${CSP_MODE:-}' });
    assert.deepEqual(mp.tmpfs, ['/tmp:size=16m']);
    assert.deepEqual(mp.ports, ['172.18.0.1:8385:8080']);
    assert.deepEqual(mp.cap_drop, ['ALL']);
    assert.deepEqual(mp.volumes, [{ type: 'bind', source: '${MP_DATA_DIR:-./data}', bind: { create_host_path: false } }]);
    assert.deepEqual(mp.healthcheck.test.slice(0, 3), ['CMD', 'node', '-e']);
    assert.match(mp.healthcheck.test[3], /^fetch\('http:\/\/127\.0\.0\.1:8080\/'\)/);
    assert.deepEqual(Object.keys(mp).slice(0, 3), ['build', 'init', 'count'], 'key order is kept');
  });
  test('a "#" inside a quoted value or without a space before it is not a comment', () => {
    assert.deepEqual(parseYaml('a: "x # y"\nb: x#y\nc: z # gone'), { a: 'x # y', b: 'x#y', c: 'z' });
  });
  test('CRLF input is read like LF input', () => {
    assert.deepEqual(parseYaml('a: 1\r\nb:\r\n  - x\r\n'), { a: 1, b: ['x'] });
  });
  test('refuses what it does not know', () => {
    refuses(() => parseYaml('a: 1\na: 2'), /duplicate key/);
    refuses(() => parseYaml('a: &x 1'), /refuses/);
    refuses(() => parseYaml('a: *x'), /refuses/);
    refuses(() => parseYaml('a: !!str 1'), /refuses/);
    refuses(() => parseYaml('a: |\n  text'), /refuses/);
    refuses(() => parseYaml('a: >\n  text'), /refuses/);
    refuses(() => parseYaml('---\na: 1'), /document marker/);
    refuses(() => parseYaml('a:\n\tb: 1'), /tab/);
    refuses(() => parseYaml('a: yes'), /quote it/);
    refuses(() => parseYaml('a: True'), /true or false/);
    refuses(() => parseYaml('a: 0755'), /octal/);
    refuses(() => parseYaml('a: b: c'), /nested mapping/);
    refuses(() => parseYaml('a: [1, 2'), /does not end on its line/);
    refuses(() => parseYaml('a: [[1], 2]'), /nested flow/);
    refuses(() => parseYaml('a: "open'), /does not end on its line/);
    refuses(() => parseYaml('a: "\\x41"'), /escape/);
    refuses(() => parseYaml('a: "x" y'), /unexpected text/);
    refuses(() => parseYaml('"a": 1'), /cannot read this line/);
    refuses(() => parseYaml('<<: x'), /refused|cannot read/);
    refuses(() => parseYaml('a: { b: 1 }\n  c: 2'), /bad indentation/);
    refuses(() => parseYaml('a:\n- x'), /sequence item where a key/);
    refuses(() => parseYaml('a:\n  - - x'), /nested sequence/);
    refuses(() => parseYaml('a:\n    b: 1\n  c: 2'), /bad indentation/);
    refuses(() => parseYaml('just text'), /cannot read this line/);
    refuses(() => parseYaml('# nothing\n\n'), /holds no data/);
    refuses(() => parseYaml('__proto__: 1'), /refused/);
  });
  test('a flow mapping reads scalars only', () => {
    assert.deepEqual(parseYaml('bind: { create_host_path: false, n: 2 }'), { bind: { create_host_path: false, n: 2 } });
    refuses(() => parseYaml('bind: { "a": 1 }'), /quoted item/);
    refuses(() => parseYaml('bind: { x }'), /cannot read a flow mapping entry/);
  });
});

describe('parseDotenv', () => {
  test('NAME=value and NAME=\'value\' between comments and blank lines; spaces and apostrophes inside an unquoted value stay', () => {
    const text = ['# a comment', '', 'A=1', '  B=two words  ', "C='x # y $z'", "D=https://<this site's address>/", 'E=', "F=''", '# G=commented'].join('\r\n');
    assert.deepEqual(parseDotenv(`\uFEFF${text}\n`), { A: '1', B: 'two words', C: 'x # y $z', D: "https://<this site's address>/", E: '', F: '' });
  });
  test('refuses what Compose would read by other rules, and a name given twice', () => {
    refuses(() => parseDotenv('A=1\nA=2'), /line 2: duplicate key/);
    refuses(() => parseDotenv('A="x"'), /double quote/);
    refuses(() => parseDotenv('A=x"y'), /double quote/);
    refuses(() => parseDotenv("A='x\"y'"), /double quote/);
    refuses(() => parseDotenv('export A=1'), /not a NAME=value line/);
    refuses(() => parseDotenv('A = 1'), /not a NAME=value line/);
    refuses(() => parseDotenv('A'), /not a NAME=value line/);
    refuses(() => parseDotenv('A=abc#def'), /holds "#" or "\$"/);
    refuses(() => parseDotenv('A=x # a comment'), /holds "#" or "\$"/);
    refuses(() => parseDotenv('A=$HOME'), /holds "#" or "\$"/);
    refuses(() => parseDotenv('A= x'), /starts with a space/);
    refuses(() => parseDotenv("A='open"), /single-quoted/);
    refuses(() => parseDotenv("A='"), /single-quoted/);
    refuses(() => parseDotenv("A='x' # a comment"), /single-quoted/);
    refuses(() => parseDotenv("A='it's'"), /single-quoted/);
    refuses(() => parseDotenv("A='x\\'"), /single-quoted/);
    refuses(() => parseDotenv('__proto__=1'), /refused/);
    refuses(() => parseDotenv(null), /not a string/);
  });
});

describe('interpolate', () => {
  test('${NAME:-default}: the value when set, the default when unset or empty; a value without "$" is itself', () => {
    assert.equal(interpolate('${A:-d}', { A: 'x y' }), 'x y');
    assert.equal(interpolate('${A:-d}', {}), 'd');
    assert.equal(interpolate('${A:-d}', { A: '' }), 'd');
    assert.equal(interpolate('${A:-}', {}), '');
    assert.equal(interpolate('${A:-./data}', { B: 'other' }), './data');
    assert.equal(interpolate('${constructor:-d}', {}), 'd');
    assert.equal(interpolate('0.0.0.0', {}), '0.0.0.0');
  });
  test('refuses every other form', () => {
    for (const value of ['${A}', '$A', '${A-d}', '${A:?set it}', '${A?x}', '${A:+x}', 'x${A:-}', '${A:-}y', '${A:-${B:-}}', '${A:-}${B:-}', '$$A']) {
      refuses(() => interpolate(value, { A: 'x' }), /only \$\{NAME:-default\} is read/);
    }
    refuses(() => interpolate(8080, {}), /not a string/);
  });
});
