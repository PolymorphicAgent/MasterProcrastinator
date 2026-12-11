// The parent's PDF check for v1.1.3 (roadmap §7, "PDF check"): does a PDF opened from classic in a new tab, through an
// object URL of type application/pdf, render in headed Chromium under classic's CSP (object-src 'none' is inherited)?
// Control: the same steps from /__dev/ref/live1.0/, which the dev server serves with no CSP.
// Usage: node pdfcheck.mjs <scratch dir>   (serves the main checkout read-only on --port 0; kills everything in finally)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const REPO = '<the main checkout>'; // the absolute path of the main checkout in the run (a machine path, removed here)
const require = createRequire(`${REPO}/.claude/worktrees/v1.1.2-multitab/package.json`);
const { chromium } = require('@playwright/test');
const OUT = process.argv[2];
const pdfB64 = readFileSync(`${OUT}/check.pdf`).toString('base64');

const srv = spawn(process.execPath, [`${REPO}/server/mp-server.mjs`, '--dev', '--port', '0'], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
let srvOut = '';
srv.stderr.on('data', (d) => { srvOut += d; });
const port = await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no port in 30 s: ${srvOut}`)), 30_000);
  srv.stdout.on('data', (d) => {
    srvOut += d;
    const m = /port:\s*(\d+)/.exec(srvOut);
    if (m) { clearTimeout(t); resolve(Number(m[1])); }
  });
  srv.on('exit', (c) => reject(new Error(`server exited ${c}: ${srvOut}`)));
});

const results = { port, serverPid: srv.pid, cases: [] };
let browser;
try {
  browser = await chromium.launch({ headless: false });
  for (const [label, path, how] of [
    ['classic, CSP, window.open', '/', 'open'],
    ['classic, CSP, <a target=_blank rel=noopener>', '/', 'anchor'],
    ['live1.0 copy, no CSP, window.open (control)', '/__dev/ref/live1.0/', 'open'],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 760 } });
    const log = [];
    ctx.on('page', (p) => {
      p.on('console', (m) => log.push(`[popup ${m.type()}] ${m.text()}`));
      p.on('pageerror', (e) => log.push(`[popup pageerror] ${e.message}`));
    });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') log.push(`[opener error] ${m.text()}`); });
    const resp = await page.goto(`http://127.0.0.1:${port}${path}`);
    const csp = resp.headers()['content-security-policy'] ?? null;
    await page.waitForTimeout(1500);
    const [popup] = await Promise.all([
      ctx.waitForEvent('page', { timeout: 15_000 }),
      page.evaluate(([b64, mode]) => {
        const bin = atob(b64);
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([u8], { type: 'application/pdf' }));
        if (mode === 'open') { window.open(url, '_blank'); return url; }
        const a = document.createElement('a');
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
        document.body.appendChild(a); a.click(); a.remove();
        return url;
      }, [pdfB64, how]),
    ]);
    await popup.waitForLoadState('load', { timeout: 15_000 }).catch((e) => log.push(`[load] ${e.message}`));
    await popup.waitForTimeout(5000);
    const shot = `${OUT}/popup-${results.cases.length + 1}.png`;
    await popup.screenshot({ path: shot }).catch((e) => log.push(`[screenshot] ${e.message}`));
    const info = await popup.evaluate(() => ({
      url: location.href.slice(0, 80),
      contentType: document.contentType,
      embeds: [...document.querySelectorAll('embed, object, iframe')].map((e) => `${e.tagName} type=${e.getAttribute('type')} src=${(e.getAttribute('src') || '').slice(0, 40)}`),
      bodyText: document.body ? document.body.innerText.slice(0, 200) : null,
    })).catch((e) => ({ evaluateError: e.message }));
    results.cases.push({ label, path, csp, info, shot, log });
    await ctx.close();
  }
  results.browserVersion = browser.version();
} finally {
  if (browser) await browser.close().catch(() => {});
  srv.kill();
}
writeFileSync(`${OUT}/result.json`, JSON.stringify(results, null, 1));
console.log(JSON.stringify(results, null, 1));
