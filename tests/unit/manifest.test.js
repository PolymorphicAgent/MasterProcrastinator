// The web app manifest and the images (v1.7.0, items 6 and 7). The expectations are spelled out here on purpose. No browser:
// a PNG's size and alpha come from its header and chunks, an icon file's entries from its directory. Whether a browser
// accepts the manifest and decodes the images is updates.spec.js's (UP10).
//
// The images were made once, with ffmpeg, from the 1920 px logo and the old favicon (the commands are in the Log of
// docs/progress/v1.7.0.md); another ffmpeg gives other bytes, so nothing here compares a PNG's bytes.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { isAllowed } from '../../server/lib/allowlist.mjs';
import { APP_PAGE, REPO_ROOT, classicPath } from '../helpers/paths.js';
import { trackedFiles } from '../helpers/repo-lint.js';

const file = (rel) => path.join(REPO_ROOT, ...rel.split('/'));
const read = (rel) => fs.readFileSync(file(rel));
const text = (rel) => fs.readFileSync(file(rel), 'utf8');
const manifest = () => JSON.parse(text('manifest.webmanifest'));
const served = (rel) => isAllowed(rel, { dev: false, caseInsensitive: false });

/** { width, height, alpha } of a PNG: the IHDR, and a colour type with alpha or a tRNS chunk. */
function pngInfo(rel) {
  const b = read(rel);
  assert.deepEqual([...b.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${rel} is not a PNG`);
  assert.equal(b.toString('latin1', 12, 16), 'IHDR', rel);
  const colorType = b[25];
  const chunks = [];
  for (let at = 8; at + 8 <= b.length; at += 12 + b.readUInt32BE(at)) chunks.push(b.toString('latin1', at + 4, at + 8));
  assert.ok(chunks.includes('IEND'), `${rel} has no IEND`);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), alpha: colorType === 4 || colorType === 6 || chunks.includes('tRNS') };
}

/** An .ico's entries: the directory's fields but the offset, and each image's bytes. */
function icoEntries(b) {
  assert.equal(b.readUInt16LE(0), 0, 'reserved');
  assert.equal(b.readUInt16LE(2), 1, 'an icon, not a cursor');
  return Array.from({ length: b.readUInt16LE(4) }, (_, k) => {
    const e = 6 + 16 * k;
    const length = b.readUInt32LE(e + 8);
    const offset = b.readUInt32LE(e + 12);
    assert.ok(offset + length <= b.length, `entry ${k} ends past the file`);
    return { size: b[e], head: b.subarray(e, e + 12).toString('hex'), data: b.subarray(offset, offset + length) };
  });
}

/** Every candidate URL of every srcset in a source: an attribute in HTML, a property assignment in a module. */
function srcsetFiles(source) {
  const lists = [...source.matchAll(/\bsrcset\s*=\s*(["'])([^"']*)\1/g)].map((m) => m[2]);
  return lists.flatMap((list) => list.split(',').map((c) => c.trim().split(/\s+/)[0]));
}

let tracked;
before(async () => {
  tracked = await trackedFiles();
});

describe('manifest.webmanifest', () => {
  test('every field', () => {
    assert.deepEqual(manifest(), {
      id: '/',
      name: 'Master Procrastinator',
      short_name: 'Procrastinator',
      description: 'A task manager that runs entirely in your browser.',
      lang: 'en',
      start_url: './',
      scope: './',
      display: 'standalone',
      background_color: '#0b1220',
      theme_color: '#0b1220',
      icons: [
        { src: 'img/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: 'img/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: 'img/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    });
  });

  test('it is tracked and served; start_url has no query, so an installed app still follows "Always open classic"', () => {
    assert.ok(tracked.includes('manifest.webmanifest'));
    assert.ok(served('manifest.webmanifest'));
    assert.ok(!manifest().start_url.includes('?'), manifest().start_url);
  });

  test("the description is ABOUT's first sentence, and both colors are Midnight's --bg", () => {
    const first = text('ABOUT.md').split('\n').find((line) => line.trim() !== '' && !line.startsWith('#'));
    assert.equal(manifest().description, first.slice(0, first.indexOf('.') + 1));
    const bg = /--bg:\s*(#[0-9a-f]{6});/.exec(text('styles/tokens.css'))[1];
    assert.equal(manifest().background_color, bg);
    assert.equal(manifest().theme_color, bg);
  });

  test('each icon is relative, tracked in exact case, served, and its PNG header is its "sizes"', () => {
    const { icons } = manifest();
    assert.equal(icons.length, 3);
    for (const { src, sizes } of icons) {
      assert.ok(!src.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(src), `${src} is not relative`);
      assert.ok(tracked.includes(src), `${src} is no tracked file (exact case)`);
      assert.ok(served(src), `${src} is not served`);
      const { width, height } = pngInfo(src);
      assert.equal(`${width}x${height}`, sizes, src);
    }
  });
});

describe('the images', () => {
  test('each has its size; the maskable and the touch icon are opaque, the logos and the plain icons keep their alpha', () => {
    const want = {
      'img/logo-140.png': [140, true],
      'img/logo-280.png': [280, true],
      'img/icon-192.png': [192, true],
      'img/icon-512.png': [512, true],
      'img/icon-maskable-512.png': [512, false],
      'img/apple-touch-icon.png': [180, false],
    };
    for (const [rel, [side, alpha]] of Object.entries(want)) {
      assert.ok(tracked.includes(rel), `${rel} is not tracked`);
      assert.deepEqual(pngInfo(rel), { width: side, height: side, alpha }, rel);
    }
  });

  test("the favicon holds the 16, 32 and 48 px entries of classic's (the old) favicon, their bytes unchanged, and nothing else", () => {
    const mine = read('img/favicon.ico');
    const entries = icoEntries(mine);
    const old = icoEntries(fs.readFileSync(classicPath('img', 'favicon.ico'))).filter((e) => [16, 32, 48].includes(e.size));
    assert.deepEqual(entries.map((e) => e.size).sort((a, b) => a - b), [16, 32, 48]);
    assert.deepEqual(old.map((e) => e.size), entries.map((e) => e.size));
    entries.forEach((e, k) => {
      assert.equal(e.head, old[k].head, `the directory entry of ${e.size} px`);
      assert.ok(e.data.equals(old[k].data), `the image of ${e.size} px`);
    });
    assert.equal(mine.length, 6 + 16 * 3 + entries.reduce((n, e) => n + e.data.length, 0), 'no bytes besides');
  });

  test('every srcset file of index.html and about.js is tracked and served', () => {
    for (const source of [APP_PAGE, 'src/ui/settings/about.js']) {
      const files = srcsetFiles(text(source));
      assert.ok(files.length >= 2, `${source}: read ${files.length} srcset files`);
      for (const rel of files) {
        assert.ok(tracked.includes(rel), `${source}: ${rel} is no tracked file (exact case)`);
        assert.ok(served(rel), `${source}: ${rel} is not served`);
      }
    }
  });

  test('no file of img/ is over 165 KB and the folder is under 460 KB (S6)', () => {
    const sizes = fs.readdirSync(file('img'), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => [e.name, fs.statSync(path.join(e.parentPath, e.name)).size]);
    assert.ok(sizes.length >= 10, `read ${sizes.length} files`);
    for (const [name, size] of sizes) assert.ok(size <= 165_000, `img/${name} is ${size} bytes`);
    const total = sizes.reduce((n, [, size]) => n + size, 0);
    assert.ok(total < 460_000, `img/ is ${total} bytes`);
  });

  test('latest.json and the 1920 px logo are gone (classic keeps its own copy of the logo)', () => {
    for (const rel of ['latest.json', 'img/1920.png']) {
      assert.ok(!fs.existsSync(file(rel)), rel);
      assert.ok(!tracked.includes(rel), `${rel} is still tracked`);
    }
    assert.ok(fs.existsSync(classicPath('img', '1920.png')), "classic's original stays");
  });
});
