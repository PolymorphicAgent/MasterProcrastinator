// Reminders against the real reminder server (v1.8.2; the brief's Tests, "reminders-server"): the app and `mp-server`'s routes together, and what the other
// specs' mock can't show.
//
// Each test starts its own `mp-server --dev` of this checkout on a free port, with a fresh access key, a temporary `DATA_DIR` and a fake ntfy on loopback as
// `NTFY_SERVER` (tests/server/reminders.helpers.js). The page's baseURL is that server, or (RS3) a loopback proxy in front of it that can hold one schedule
// back. The clock is the real one: no case needs a debounce or a retry that doesn't go at once but RS1's change, which waits its 2 s. Desktop only.
//
// Mutations each case must fail on (shown once in a scratch copy, never committed; the progress Log names them):
//   RS1  the token not sent as a Bearer header; a new topic kept on this side only; the server's own 401 not clearing the device
//   RS2  a refusal of the mock that the server words differently (the mock's `UNAUTHORIZED`, `OFF` or `tooMany`)
//   RS3  a schedule sent with `keepalive: true`: the closed tab's full schedule lands after the Pause's empty one

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test as base, expect } from '@playwright/test';
import { guard, allowOriginForTest } from '../../helpers/guard.js';
import { REPO_ROOT, request, startServer } from '../../helpers/mpserver.js';
import { REAL_URL } from '../../helpers/urls.js';
import { api, cleanEnv, fakeNtfy, makeKey, unlock } from '../../server/reminders.helpers.js';
import { REMINDER_WORDS as W } from '../../../src/ui/reminders-model.js';
import { noWebGL, storeIdle, waitBooted } from './support.js';
import { OFF, UNAUTHORIZED, remindersState, remindersStored, seedReminders, tooMany } from './reminders-support.js';

const TOPIC = 'rs-topic-0123456789abcdef';
const NEW_TOPIC = 'rs-second-topic-0123456789';

/**
 * A loopback proxy that stands for a slow link: `holdNext()` makes it keep the next PUT of a schedule back. `release()` passes it on only if the browser
 * hasn't dropped its connection by then (a request that outlives its page is still there), and resolves to 'sent' or 'dropped'.
 */
async function slowLink(target) {
  const to = new URL(target);
  let armed = false;
  let held = null;
  const server = http.createServer((req, res) => {
    const chunks = [];
    let gone = false;
    let onGone = () => {};
    const closed = new Promise((resolve) => { onGone = resolve; });
    res.on('close', () => {
      if (!res.writableEnded) { gone = true; onGone(); }
    });
    req.on('error', () => {});
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', async () => {
      const body = Buffer.concat(chunks);
      const forward = () => new Promise((done) => {
        const up = http.request({
          host: to.hostname, port: to.port, path: req.url, method: req.method, agent: false,
          headers: { ...req.headers, host: to.host, ...(req.headers.origin ? { origin: to.origin } : {}) },
        }, (answer) => {
          if (!gone) res.writeHead(answer.statusCode, answer.headers);
          answer.pipe(res);
          answer.on('end', done);
        });
        up.on('error', () => { res.destroy(); done(); });
        up.end(body);
      });
      if (!armed || req.method !== 'PUT' || req.url !== '/api/reminders/schedule') return forward();
      armed = false;
      let go;
      const released = new Promise((resolve) => { go = resolve; });
      held = {
        count: JSON.parse(body.toString('utf8')).reminders.length,
        closed,
        async release() {
          go();
          return result;
        },
      };
      const result = released.then(async () => {
        if (gone) return 'dropped';
        await forward();
        return 'sent';
      });
      return undefined;
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    holdNext: () => { armed = true; held = null; },
    held: () => held,
    async close() {
      const done = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await done;
    },
  };
}

const test = base.extend({
  /** Whether the page talks to the server through the slow link. */
  proxied: [false, { option: true }],
  site: async ({ proxied }, use, testInfo) => {
    const cleanups = [];
    try {
      const key = makeKey('e2e');
      const data = fs.mkdtempSync(path.join(os.tmpdir(), 'mp-e2e-reminders-'));
      cleanups.push(() => fs.rmSync(data, { recursive: true, force: true }));
      const ntfy = await fakeNtfy({ after: (fn) => cleanups.push(fn) });
      const srv = await startServer({ dev: true, env: cleanEnv({ MP_KEYS: key.entry, DATA_DIR: data, NTFY_SERVER: ntfy.url, CSP_MODE: 'enforce' }) });
      cleanups.push(() => srv.stop());
      expect(fs.realpathSync(srv.root), 'the server serves this checkout').toBe(fs.realpathSync(REPO_ROOT));
      let url = srv.url;
      let link = null;
      if (proxied) {
        link = await slowLink(srv.url);
        cleanups.push(() => link.close());
        url = link.url;
      }
      allowOriginForTest(testInfo, url);
      await use({ srv, key, ntfy, link, url });
    } finally {
      for (const cleanup of cleanups.reverse()) await cleanup();
    }
  },
  baseURL: async ({ site }, use) => {
    await use(site.url);
  },
});

test.beforeEach(async ({ context }) => {
  await noWebGL(context);
});

test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== 'desktop', 'storage and requests do not depend on the width (brief v1.8.2, Tests)'));

guard({ allow: (testInfo) => (testInfo.title.startsWith('RS1. ') ? [{ match: /status of 401/, reason: 'the test forgets the device from outside, then the page sends' }] : []) });

const pad = (n) => String(n).padStart(2, '0');
/** `days` from now as a due date (the page and this process share the machine's time zone). */
const inDays = (days) => {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const item = (id, title) => ({
  id, title, due: inDays(3), dueTime: '10:00', description: '', color: '#6d28d9', iconId: null, attachments: [], completed: false, createdAt: 1757450000000, reminders: [60],
});
const LIST = () => [item('t_a', 'Alpha')];

async function openReady(page) {
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await storeIdle(page);
}

async function openTab(page) {
  await page.getByRole('button', { name: 'Open settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings', exact: true });
  await dialog.getByRole('tab', { name: 'Notifications', exact: true }).click();
  return { dialog, panel: dialog.locator('#settings-panel-notifications') };
}

/** What the real server says of the device with `token`. */
async function serverStatus(srv, token) {
  const res = await api(srv, 'GET', 'status', { token });
  expect(res.status, res.text).toBe(200);
  return JSON.parse(res.text);
}

test('RS1. unlock, the first schedule, the status, a test that reaches ntfy and a new topic; forgotten from outside, the next load drops the device', async ({ page, site }) => {
  const { srv, key, ntfy } = site;
  expect(JSON.parse((await request(srv, '/api/health')).text)).toEqual({ ok: true, reminders: 'on' });
  await seedReminders(page, { mode: 'locked', list: LIST() });
  await openReady(page);
  const { panel } = await openTab(page);
  await panel.getByRole('textbox', { name: W.topicLabel, exact: true }).fill(TOPIC);
  await panel.getByLabel(W.keyLabel, { exact: true }).fill(key.key);
  await panel.getByRole('button', { name: W.unlock, exact: true }).click();
  await expect(panel.getByText(W.on, { exact: true })).toBeVisible();
  const { device } = await remindersStored(page);
  expect(device.topic).toBe(TOPIC);
  await expect.poll(async () => (await serverStatus(srv, device.token)).count).toBe(1);
  await expect(panel.getByText(/^1 reminder on the server, last sent to it /)).toBeVisible();

  await panel.getByRole('button', { name: W.sendTest, exact: true }).click();
  await expect(panel.getByText(W.testSent, { exact: true })).toBeVisible();
  expect(JSON.parse((await ntfy.next(1)).body).topic).toBe(TOPIC);

  await panel.getByRole('textbox', { name: W.topicLabel, exact: true }).fill(NEW_TOPIC);
  await panel.getByRole('button', { name: W.saveTopic, exact: true }).click();
  await expect(panel.getByText(W.topicSaved, { exact: true })).toBeVisible();
  expect((await serverStatus(srv, device.token)).topic).toBe(NEW_TOPIC);
  await panel.getByRole('button', { name: W.sendTest, exact: true }).click();
  expect(JSON.parse((await ntfy.next(2)).body).topic).toBe(NEW_TOPIC);

  // another device of the key forgets this one, while no page of the app is open: the tab's own look at the status after a press would be the first to hear it
  await page.goto('about:blank');
  const other = JSON.parse((await unlock(srv, key.key, { topic: TOPIC })).text);
  expect((await api(srv, 'DELETE', `device/${device.deviceId}`, { token: other.token })).status).toBe(204);
  await page.goto(REAL_URL);
  expect(await waitBooted(page)).toBe('ready');
  await expect(page.getByText('Reminders stopped: this device was forgotten.', { exact: true })).toBeVisible();
  await expect.poll(async () => (await remindersState(page)).mode).toBe('locked');
  const stored = await remindersStored(page);
  expect([stored.device, stored.settings.enabled]).toEqual([null, false]);
});

test('RS2. the real server\'s 401, 404 and 429 are the mock\'s, word for word', async ({ site }) => {
  const { srv, key } = site;
  for (const token of [undefined, 'x'.repeat(43)]) {
    const res = await api(srv, 'GET', 'status', { token });
    expect([res.status, JSON.parse(res.text), res.headers['www-authenticate']]).toEqual([UNAUTHORIZED.status, UNAUTHORIZED.body, UNAUTHORIZED.headers['WWW-Authenticate']]);
  }
  const { token } = JSON.parse((await unlock(srv, key.key, { topic: TOPIC })).text);
  const missing = await api(srv, 'DELETE', 'device/0000000000000000', { token });
  expect([missing.status, JSON.parse(missing.text)]).toEqual([OFF.status, OFF.body]);
  // a device gets 60 calls in 10 minutes; the DELETE above was one
  for (let n = 2; n <= 60; n += 1) expect((await api(srv, 'GET', 'status', { token })).status, `call ${n}`).toBe(200);
  const over = await api(srv, 'GET', 'status', { token });
  const seconds = Number(over.headers['retry-after']);
  expect(Number.isInteger(seconds) && seconds >= 1 && seconds <= 600, over.headers['retry-after']).toBe(true);
  expect([over.status, JSON.parse(over.text)]).toEqual([tooMany(seconds).status, tooMany(seconds).body]);
});

test.describe('through a slow link', () => {
  test.use({ proxied: true });

  test('RS3. a tab closed during its full schedule, then Pause in the other: the server ends with no reminder', async ({ page, context, site }) => {
    const { srv, key, link } = site;
    const { token, deviceId } = JSON.parse((await unlock(srv, key.key, { topic: TOPIC })).text);
    await seedReminders(page, { mode: 'on', list: LIST(), device: { token, deviceId, topic: TOPIC } });
    await openReady(page);
    await expect.poll(async () => (await serverStatus(srv, token)).count).toBe(1);
    await expect.poll(async () => (await remindersState(page)).running).toBe(false);

    link.holdNext();
    const other = await context.newPage();
    await other.goto(REAL_URL); // its load sends the full schedule, which the link keeps back
    await expect.poll(() => link.held()?.count).toBe(1);
    const held = link.held();
    await other.close();

    await page.bringToFront();
    const { panel } = await openTab(page);
    await panel.getByRole('button', { name: W.pause, exact: true }).click();
    await expect(panel.getByText(W.paused, { exact: true })).toBeVisible();
    await expect.poll(async () => (await serverStatus(srv, token)).count).toBe(0);
    await expect.poll(async () => (await remindersState(page)).quiet).toBe(true);
    // the link delivers what it kept, if the browser hasn't dropped it: a connection that is closing is given the time to say so
    let timer;
    await Promise.race([held.closed, new Promise((resolve) => { timer = setTimeout(resolve, 5000); })]);
    clearTimeout(timer);
    await held.release();
    expect((await serverStatus(srv, token)).count, 'the closed tab\'s full schedule never lands after the empty one').toBe(0);
  });
});
