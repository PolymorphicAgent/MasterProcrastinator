#!/usr/bin/env node
// npm run test:sw-prod (roadmap §2.7; v1.7.1, brief item 7): the stamped tree, served in production mode, in a real browser.
// Finalize runs it after check:stamp. It is not part of `npm test`, since it needs the stamp.
//
//   node tests/run-sw-prod.mjs [--root <dir>]       the stamped tree to serve; default: this repository
//
// First check:stamp of that tree (a placeholder or a stale precache list stops here), then the tree's own server, without --dev,
// on a free port, and Chromium through the steps of tests/helpers/sw-prod.js. For a tree stamped with --kill-sw those are the
// switched-off case (no worker, no kept copy), and the ok line says so.
// EXIT: 0 passed, 1 a check or a step failed, 2 a usage error.

import path from 'node:path';
import process from 'node:process';
import { checkStamp, readStamp } from '../tools/stamp.mjs';
import { REPO_ROOT, startServer } from './helpers/mpserver.js';
import { swProdSteps } from './helpers/sw-prod.js';

async function run(root) {
  const check = checkStamp(root);
  if (!check.ok) {
    for (const problem of check.problems) console.error(`sw-prod: check:stamp: ${problem}`);
    return 1;
  }
  const { version, build, killSW } = readStamp(root);
  const { chromium } = await import('@playwright/test');
  const server = await startServer({ script: path.join(root, 'server', 'mp-server.mjs') });
  let stopping;
  const stop = () => (stopping ??= server.stop());
  let browser;
  try {
    browser = await chromium.launch();
    const context = await browser.newContext({ baseURL: server.url, serviceWorkers: 'allow' });
    const page = await context.newPage();
    await swProdSteps({ context, page, version, build, stop, killSW });
    const passed = killSW
      ? 'killSW is on: the app is ready, with no registration and no mp- cache'
      : 'registered, controlled after a reload, and the app opens offline';
    console.log(`sw-prod: ok ${version} ${build}: ${passed}`);
    return 0;
  } catch (err) {
    console.error(`sw-prod: ${err.message}`);
    return 1;
  } finally {
    await browser?.close();
    await stop();
  }
}

const args = process.argv.slice(2);
if (args.length === 0 || (args.length === 2 && args[0] === '--root' && args[1] !== '')) {
  process.exitCode = await run(args.length ? path.resolve(args[1]) : REPO_ROOT);
} else {
  console.error('usage: node tests/run-sw-prod.mjs [--root <dir>]');
  process.exitCode = 2;
}
