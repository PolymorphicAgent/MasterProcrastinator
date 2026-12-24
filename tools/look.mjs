#!/usr/bin/env node
// The look check: the same scenes of two trees of this repository, screenshotted and compared pixel for pixel.
//
//   node tools/look.mjs --base <dir> --head <dir> [--out <dir>] [--scenario compare|notices|compare,notices] [--viewports 1440,1024,390,320] [--tolerance N] [--noise N]
//
// WHEN THE PARENT RUNS IT. In Finalize (roadmap section 2.4, step 5.2) of every version that can change what the page looks
// like or how it is laid out (roadmap DoD 5): --base is main's checkout (or the worktree that has main checked out) and
// --head is the version's worktree, so the screenshots are of the code that will merge. A version that changes nothing
// visible must come out identical: exit 0 and "0 differences". A version whose acceptance criteria name a visible change
// (a new notice, a new dialog) differs only there: read the diff images in <out>, and say in the progress file what
// differs and why. From v1.3.3, `npm run test:matrix` covers every preset too; this tool stays the quick before/after.
//
// WHAT IT SHOOTS. Classic, at /v1/ (v1.3.9): from v1.3.0 every tree holds classic's snapshot there, and from the switch-over the
// root is the new app, so the look check shows classic at the same address in both trees (a version that changes /v1/'s look, the
// A12 patch, differs from the base only there). The new app's look is the screenshot matrix (`npm run test:matrix`).
//
// WHAT IT DOES. Each tree is served by its own server/mp-server.mjs --dev --port 0 (the port is read from the server's
// start line, and the X-MP-Root header must name that tree, so a request can never reach the other checkout). Service workers are
// blocked in its pages (v1.7.1), so what is shot is what the server sends. Playwright
// is imported from the head tree's node_modules. Pages are seeded from tests/fixtures/look-tasks.json (of the head
// tree), with the particles off, and shot at 1440, 1024 and 390 px wide (the default of --viewports; 320 is also known, so
// `--viewports 1440,1024,390,320` adds the narrowest phone; the order given is the order shot, and an unknown name, a
// duplicate or an empty list is a usage error) in Midnight and Soft Light. The typing title is
// masked (it animates). The two images of a scene are compared pixel for pixel in a page canvas (no npm dependency); the
// diff image shows differing pixels in red. Scenes: the task list (full page), Settings, the New task dialog and About
// (the last three at 1440 and 1024 only).
//   --scenario notices  adds the head's notice states (a broken seal, an unreadable hw.tasks, file storage unavailable, and
//                       the last two together) in both themes at every --viewports width but 1024: screenshots and notices.json, no diff
//                       (the base has no notice). It needs a head with v1/js/store.js (v1.1.2 or later).
// OUTPUT. <out> (default <head>/test-results-look/, which is git-ignored) gets the PNGs, summary.json, and each server's log.
// Never put it under <head>/test-results/: the next `npm test` in that worktree empties that folder at start, and the diff
// images must be read and described before then. summary.json and the first line also say which commit and branch each tree
// is at, and the tool warns when the base is not `main`'s tip (a main checkout may have another branch checked out).
// EXIT. 0: no difference outside the mask and no new page error; 1: a difference (a pixel whose largest channel differs
// by more than --tolerance, default 0, in more than --noise pixels of a scene, default 64, or a different size) or a page
// error only the head has; 2: the tool could not run. The noise floor exists because Chromium's software raster leaves a
// few stray pixels at the blurred shadow edge above the New task dialog even when both trees are the same checkout (8 to
// 28 pixels, never more, in the run that set the default); a scene that differs by no more than --noise is listed in the
// summary as "withinNoise" with its bounding box, and --noise 0 turns the floor off. The floor applies to the dialog scenes
// (Settings, New task, About) only, never to the task list, and a withinNoise entry is not a pass by itself: open its
// -diff.png and name it in the progress file. It was calibrated on Windows; on Linux (other fonts, another raster) run the tool
// once with the same tree as base and head (`--base . --head .`), which must report 0 differences, and record the largest
// withinNoise count in docs/progress/state.md (docs/agents/new-machine.md, section 7).
// Every server it started is stopped by its PID before it exits, whatever happens.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/** The page that is shot in each tree: classic's, under /v1/ (the root is the new app from the switch-over). */
export const LOOK_PAGE = '/v1/';

const USAGE = 'usage: node tools/look.mjs --base <dir> --head <dir> [--out <dir>] [--scenario compare|notices|compare,notices] [--viewports 1440,1024,390,320] [--tolerance N] [--noise N]';

export function parseArgs(argv) {
  const opts = { base: null, head: null, out: null, scenario: 'compare', viewports: DEFAULT_VIEWPORTS, tolerance: 0, noise: 64, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = eq > 0 ? arg.slice(0, eq) : arg;
    const value = () => {
      const v = eq > 0 ? arg.slice(eq + 1) : argv[++i];
      if (v === undefined) throw new Error(`${flag} needs a value`);
      return v;
    };
    if (flag === '--base') opts.base = value();
    else if (flag === '--head') opts.head = value();
    else if (flag === '--out') opts.out = value();
    else if (flag === '--scenario') opts.scenario = value();
    else if (flag === '--viewports') opts.viewports = value();
    else if (flag === '--tolerance') opts.tolerance = Number(value());
    else if (flag === '--noise') opts.noise = Number(value());
    else if (flag === '--help' || flag === '-h') opts.help = true;
    else throw new Error(`unknown argument ${JSON.stringify(arg)}`);
  }
  if (opts.help) return opts;
  if (!opts.base || !opts.head) throw new Error('--base and --head are required');
  if (!Number.isFinite(opts.tolerance) || opts.tolerance < 0) throw new Error('--tolerance must be a number of at least 0');
  if (!Number.isFinite(opts.noise) || opts.noise < 0) throw new Error('--noise must be a number of at least 0');
  const scenarios = opts.scenario.split(',').map((s) => s.trim()).filter(Boolean);
  for (const s of scenarios) if (!['compare', 'notices'].includes(s)) throw new Error(`unknown scenario ${JSON.stringify(s)}`);
  if (!scenarios.length) throw new Error('--scenario is empty');
  opts.scenarios = scenarios;
  const names = opts.viewports.split(',').map((s) => s.trim());
  if (names.length === 1 && names[0] === '') throw new Error('--viewports is empty');
  for (const n of names) if (!VIEWPORTS.some((v) => v.name === n)) throw new Error(`unknown viewport ${JSON.stringify(n)} (known: ${VIEWPORTS.map((v) => v.name).join(', ')})`);
  if (new Set(names).size !== names.length) throw new Error('--viewports names a width twice');
  opts.viewportList = names.map((n) => VIEWPORTS.find((v) => v.name === n));
  return opts;
}

const canon = (p) => {
  const r = fs.realpathSync.native(path.resolve(p));
  return process.platform === 'win32' ? r.toLowerCase() : r;
};

const started = []; // { child, pid, label }

// The commit and branch a tree is at (null when it is not a git checkout), and `main`'s tip as seen from the head tree.
function gitOut(dir, args) {
  try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
}
const treeInfo = (dir) => ({ commit: gitOut(dir, ['rev-parse', 'HEAD']), branch: gitOut(dir, ['rev-parse', '--abbrev-ref', 'HEAD']) });

// Kills each server this run started, by the PID it was given at spawn, once. Never by name or pattern.
function stopAll() {
  const stopped = [];
  for (const s of started) {
    if (!s.killed && s.child.exitCode === null && s.child.signalCode === null) {
      s.killed = true;
      try { process.kill(s.pid); } catch { /* already gone */ }
    }
    stopped.push({ label: s.label, pid: s.pid });
  }
  return stopped;
}

async function waitStopped() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && started.some((s) => s.child.exitCode === null && s.child.signalCode === null)) {
    await new Promise((r) => setTimeout(r, 50));
  }
}

function startServer(root, label, outDir) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.HOST; delete env.PORT; delete env.CSP_MODE;
    const child = spawn(process.execPath, ['server/mp-server.mjs', '--dev', '--port', '0'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const entry = { child, pid: child.pid, label };
    started.push(entry);
    const logFile = path.join(outDir, `server-${label}.log`);
    fs.writeFileSync(logFile, '');
    let buf = '';
    let settled = false;
    const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error(`the ${label} server did not start in 20 s: ${buf}`)); } }, 20000);
    const onData = (kind) => (d) => {
      buf += d;
      fs.appendFileSync(logFile, `${kind} ${d}`);
      const port = /port: (\d+)/.exec(buf)?.[1];
      const rootLine = /root: (.*)/.exec(buf)?.[1];
      if (!settled && port && rootLine) { settled = true; clearTimeout(timer); resolve({ ...entry, port: Number(port), root: rootLine.trim() }); }
    };
    child.stdout.on('data', onData('OUT'));
    child.stderr.on('data', onData('ERR'));
    child.on('exit', (code, sig) => {
      fs.appendFileSync(logFile, `EXIT code=${code} signal=${sig}\n`);
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`the ${label} server exited (${code}): ${buf}`)); }
    });
  });
}

function getRootHeader(port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/', headers: { Host: `127.0.0.1:${port}` } }, (res) => {
      res.resume();
      resolve(res.headers['x-mp-root'] ?? null);
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('timeout')));
  });
}

async function checkRoot(server, dir) {
  const header = await getRootHeader(server.port);
  if (!header) throw new Error(`the ${server.label} server sent no X-MP-Root header`);
  let named;
  try { named = decodeURIComponent(header); } catch { named = header; }
  if (canon(named) !== canon(dir)) throw new Error(`the ${server.label} server serves ${named}, not ${dir}`);
}

const dayString = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

function loadTasks(headDir) {
  const fixture = JSON.parse(fs.readFileSync(path.join(headDir, 'tests', 'fixtures', 'look-tasks.json'), 'utf8'));
  return fixture.tasks.map((t, i) => {
    const { dueInDays, ...rest } = t;
    return { ...rest, due: dueInDays === null || dueInDays === undefined ? '' : dayString(dueInDays), createdAt: fixture.createdAtBase + i * 1000 };
  });
}

// Headless Chromium's software-GL performance warning: it appears now and then, in either tree, and says nothing about the page
// (the console guard of the test suite allows it everywhere for the same reason).
const KNOWN_NOISE = /GL Driver Message|GPU stall due to ReadPixels/;
const keepMessage = (m) => (m.type() === 'error' || m.type() === 'warning') && !KNOWN_NOISE.test(m.text());

const VIEWPORTS = [
  { name: '1440', opts: { viewport: { width: 1440, height: 900 } }, dialogs: true },
  { name: '1024', opts: { viewport: { width: 1024, height: 768 } }, dialogs: true },
  { name: '390', opts: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, dialogs: false },
  { name: '320', opts: { viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true }, dialogs: false },
];
const DEFAULT_VIEWPORTS = '1440,1024,390';
const THEMES = ['midnight', 'soft-light'];

export async function seedPage(page, origin, tasks, theme, extra = {}) {
  await page.route(`${origin}/__look_seed__`, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>seed</title>' }));
  await page.goto(`${origin}/__look_seed__`);
  await page.evaluate(({ tasks, theme, extra }) => {
    localStorage.clear();
    localStorage.setItem('hw.tasks', JSON.stringify(tasks));
    localStorage.setItem('noFirstVisit', '1');
    // A returning user who has seen every version's notes: the JSON of a VERSION newer than any tree's, so no tree opens its
    // version notes over the scenes (B4's check, v1.1.4, reads the bare string '1.0' as older; main's read it as current).
    localStorage.setItem('lastLoadedVersion', JSON.stringify({ major: 999, minor: 0, ver: 999 }));
    localStorage.setItem('hw.particles', '0');
    localStorage.setItem('hw.mp_active_theme_v1', theme);
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
  }, { tasks, theme, extra });
  await page.goto(`${origin}${LOOK_PAGE}`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(4500); // the title types and the layout settles
}

async function shoot(browser, server, vp, theme, tasks, outDir, label) {
  const ctx = await browser.newContext({ ...vp.opts, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (keepMessage(m)) errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await seedPage(page, `http://127.0.0.1:${server.port}`, tasks, theme);
  const opts = { animations: 'disabled', caret: 'hide', mask: [page.locator('.typing-title')] };
  const shots = {};
  shots.list = await page.screenshot({ ...opts, fullPage: true });
  if (vp.dialogs) {
    const click = async (id, wait) => { await page.evaluate((i) => document.getElementById(i).click(), id); await page.waitForTimeout(wait); };
    await click('settingsBtn', 400);
    shots.settings = await page.screenshot(opts);
    await click('closeSettingsBtn', 300);
    await click('newItemBtn', 400);
    shots.editor = await page.screenshot(opts);
    await click('closeDialogBtn', 300);
    await click('settingsBtn', 200);
    await click('settingsInfo', 1500);
    shots.about = await page.screenshot(opts);
  }
  for (const [k, buf] of Object.entries(shots)) fs.writeFileSync(path.join(outDir, `${vp.name}-${theme}-${k}-${label}.png`), buf);
  await ctx.close();
  return { shots, errors };
}

// Compares two PNG buffers in a page canvas. Counts pixels whose largest channel differs by more than `tolerance`.
async function compare(browser, a, b, tolerance) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ({ a, b, tolerance }) => {
      const load = async (b64) => createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const w = Math.min(ia.width, ib.width), h = Math.min(ia.height, ib.height);
      const ca = new OffscreenCanvas(w, h).getContext('2d'); ca.drawImage(ia, 0, 0);
      const cb = new OffscreenCanvas(w, h).getContext('2d'); cb.drawImage(ib, 0, 0);
      const da = ca.getImageData(0, 0, w, h).data, db = cb.getImageData(0, 0, w, h).data;
      const out = new OffscreenCanvas(w, h); const co = out.getContext('2d'); const od = co.createImageData(w, h);
      let differing = 0, minX = w, minY = h, maxX = -1, maxY = -1;
      for (let i = 0; i < da.length; i += 4) {
        const d = Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2]), Math.abs(da[i + 3] - db[i + 3]));
        if (d > tolerance) {
          differing++;
          const p = i / 4, x = p % w, y = (p / w) | 0;
          if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
          od.data[i] = 255; od.data[i + 3] = 255;
        } else { const g = (da[i] + da[i + 1] + da[i + 2]) / 12; od.data[i] = od.data[i + 1] = od.data[i + 2] = g; od.data[i + 3] = 255; }
      }
      co.putImageData(od, 0, 0);
      const blob = await out.convertToBlob({ type: 'image/png' });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return { base: [ia.width, ia.height], head: [ib.width, ib.height], differing, bbox: differing ? [minX, minY, maxX, maxY] : null, diff: btoa(s) };
    }, { a: a.toString('base64'), b: b.toString('base64'), tolerance });
  } finally {
    await page.close();
  }
}

// The head's notice states (the base has no notice): a broken seal found on load, an unreadable hw.tasks, file storage
// unavailable (an indexedDB.open that fails at once), and the last two together.
const failOpen = () => {
  IDBFactory.prototype.open = function () {
    const request = { error: new DOMException('look check: simulated IndexedDB failure', 'UnknownError') };
    setTimeout(() => request.onerror && request.onerror({ target: request }), 0);
    return request;
  };
};
const NOTICES = [
  { name: 'seal', seed: { 'hw.tasksSeal': '0:00000000' } },
  { name: 'unreadable', seed: { 'hw.tasks': '[{"id":"t_x","tit' } },
  { name: 'nofiles', seed: {}, init: failOpen },
  { name: 'unreadable-nofiles', seed: { 'hw.tasks': '[{"id":"t_x","tit' }, init: failOpen },
];

async function noticeScenario(browser, server, tasks, outDir, viewports) {
  const rows = [];
  for (const vp of viewports.filter((v) => v.name !== '1024')) {
    for (const theme of THEMES) {
      for (const n of NOTICES) {
        const ctx = await browser.newContext({ ...vp.opts, serviceWorkers: 'block' });
        if (n.init) await ctx.addInitScript(n.init);
        const page = await ctx.newPage();
        const errors = [];
        page.on('console', (m) => { if (keepMessage(m)) errors.push(`${m.type()}: ${m.text()}`); });
        page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
        await seedPage(page, `http://127.0.0.1:${server.port}`, tasks, theme, n.seed);
        const info = await page.evaluate(() => {
          const el = document.getElementById('notice');
          if (!el) return null;
          const cs = getComputedStyle(el);
          return {
            hidden: el.hidden,
            rows: [...el.children].map((r) => ({ id: r.dataset.notice, text: r.innerText, buttons: [...r.querySelectorAll('button')].map((b) => b.textContent) })),
            style: { bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor, radius: cs.borderTopLeftRadius, font: cs.fontFamily },
            rect: el.getBoundingClientRect().toJSON(),
            docW: document.documentElement.scrollWidth,
          };
        });
        const file = (k) => path.join(outDir, `notice-${vp.name}-${theme}-${n.name}-${k}.png`);
        fs.writeFileSync(file('page'), await page.screenshot({ animations: 'disabled', caret: 'hide', mask: [page.locator('.typing-title')] }));
        if (info && !info.hidden) fs.writeFileSync(file('el'), await page.locator('#notice').screenshot({ animations: 'disabled', caret: 'hide' }));
        rows.push({ viewport: vp.name, theme, state: n.name, info, errors });
        await ctx.close();
      }
    }
  }
  fs.writeFileSync(path.join(outDir, 'notices.json'), JSON.stringify(rows, null, 1));
  return rows;
}

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (err) { console.error(`look: ${err.message}\n${USAGE}`); return 2; }
  if (opts.help) { console.log(USAGE); return 0; }
  const base = path.resolve(opts.base);
  const head = path.resolve(opts.head);
  for (const [name, dir] of [['base', base], ['head', head]]) {
    if (!fs.existsSync(path.join(dir, 'server', 'mp-server.mjs'))) { console.error(`look: ${name} ${dir} has no server/mp-server.mjs`); return 2; }
  }
  const outDir = path.resolve(opts.out ?? path.join(head, 'test-results-look'));
  fs.mkdirSync(outDir, { recursive: true });
  const playwrightEntry = path.join(head, 'node_modules', '@playwright', 'test', 'index.mjs');
  if (!fs.existsSync(playwrightEntry)) { console.error(`look: ${head} has no node_modules/@playwright/test (run npm ci --offline there)`); return 2; }
  const { chromium } = await import(pathToFileURL(playwrightEntry).href);
  const tasks = loadTasks(head);

  let browser;
  let exit = 0;
  const summary = { base, head, baseTree: treeInfo(base), headTree: treeInfo(head), mainTip: gitOut(head, ['rev-parse', 'main']), baseIsMain: null, out: outDir, scenarios: opts.scenarios, viewports: opts.viewportList.map((v) => v.name), tolerance: opts.tolerance, noise: opts.noise, withinNoise: [], compare: [], newErrors: [], notices: null, differences: 0, stoppedServers: [] };
  try {
    const sBase = await startServer(base, 'base', outDir);
    const sHead = await startServer(head, 'head', outDir);
    await checkRoot(sBase, base);
    await checkRoot(sHead, head);
    summary.baseIsMain = summary.mainTip && summary.baseTree.commit ? summary.baseTree.commit === summary.mainTip : null;
    const at = (t) => `${t.branch ?? '?'} @ ${(t.commit ?? '?').slice(0, 9)}`;
    console.log(`base ${sBase.root} (${at(summary.baseTree)}) port ${sBase.port} | head ${sHead.root} (${at(summary.headTree)}) port ${sHead.port}`);
    if (summary.baseIsMain === false) console.error(`look: WARNING: the base is ${at(summary.baseTree)}, not main's tip ${summary.mainTip.slice(0, 9)}; the comparison is not against main`);
    // The same software-WebGL flag as playwright.config.js, so the pages see the WebGL the tests see.
    browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
    if (opts.scenarios.includes('compare')) {
      for (const vp of opts.viewportList) {
        for (const theme of THEMES) {
          const A = await shoot(browser, sBase, vp, theme, tasks, outDir, 'base');
          const B = await shoot(browser, sHead, vp, theme, tasks, outDir, 'head');
          const row = { viewport: vp.name, theme, scenes: {} };
          for (const k of Object.keys(A.shots)) {
            const c = await compare(browser, A.shots[k], B.shots[k], opts.tolerance);
            fs.writeFileSync(path.join(outDir, `${vp.name}-${theme}-${k}-diff.png`), Buffer.from(c.diff, 'base64'));
            const sizeDiffers = c.base[0] !== c.head[0] || c.base[1] !== c.head[1];
            const withinNoise = k !== 'list' && c.differing > 0 && c.differing <= opts.noise && !sizeDiffers;
            row.scenes[k] = { base: c.base, head: c.head, differing: c.differing, sizeDiffers, bbox: c.bbox, withinNoise };
            if (withinNoise) summary.withinNoise.push({ viewport: vp.name, theme, scene: k, differing: c.differing, bbox: c.bbox });
            else if (c.differing || sizeDiffers) summary.differences++;
          }
          const fresh = B.errors.filter((e) => !A.errors.includes(e));
          for (const e of fresh) summary.newErrors.push({ viewport: vp.name, theme, error: e });
          row.baseErrors = A.errors; row.headErrors = B.errors;
          summary.compare.push(row);
          console.log(JSON.stringify({ viewport: vp.name, theme, scenes: row.scenes }));
        }
      }
    }
    if (opts.scenarios.includes('notices')) {
      summary.notices = await noticeScenario(browser, sHead, tasks, outDir, opts.viewportList);
      for (const r of summary.notices) console.log(JSON.stringify({ viewport: r.viewport, theme: r.theme, state: r.state, hidden: r.info?.hidden, rows: r.info?.rows?.map((x) => `${x.id}: ${x.text.slice(0, 70)}`), errors: r.errors.length }));
    }
    if (summary.differences || summary.newErrors.length) exit = 1;
  } catch (err) {
    console.error(`look: ${err.message}`);
    summary.error = err.message;
    exit = 2;
  } finally {
    if (browser) await browser.close().catch(() => {});
    summary.stoppedServers = stopAll();
    await waitStopped();
    const running = () => started.filter((s) => s.child.exitCode === null && s.child.signalCode === null);
    if (running().length) { // escalate: a server that outlived its kill is killed hard, by PID, and a survivor is an error
      for (const s of running()) { try { process.kill(s.pid, 'SIGKILL'); } catch { /* already gone */ } }
      await waitStopped();
      if (running().length) { console.error(`look: a server did not stop: ${running().map((s) => `${s.label} pid ${s.pid}`).join(', ')}`); exit = 2; }
    }
    summary.allServersExited = running().length === 0;
    summary.exit = exit;
    fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 1));
    console.log(`look: ${summary.differences} differences (${summary.withinNoise.length} more within the noise floor of ${opts.noise} pixels), ${summary.newErrors.length} new page errors, exit ${exit}; summary in ${path.join(outDir, 'summary.json')}`);
  }
  return exit;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // Stopped by PID on every way out, including Ctrl-C. Installed only when run as a script, never when a test imports the module.
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopAll(); process.exit(2); });
  process.on('exit', () => { stopAll(); });
  process.exitCode = await main();
}
