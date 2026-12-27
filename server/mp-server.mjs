#!/usr/bin/env node
// Master Procrastinator static server. Node only, no dependencies. Faces the internet from CP-1 (v1.1.6).
//
//   node server/mp-server.mjs [--dev] [--port N] [--host ADDR] [--root DIR]
//   node server/mp-server.mjs --new-key <label> [args...]
//
// It serves the folder that contains its own server/ directory (the checkout it runs from), or --root DIR, and prints
// its absolute root and port when it starts. --port 0 picks a free port. HOST (default 127.0.0.1) and PORT (default 8080)
// environment variables are the defaults for --host and --port; unset means absent or empty. CSP_MODE=report-only
// (default and "enforce": the enforced policy) is the emergency switch that sends the Content-Security-Policy as
// Report-Only; any other non-empty value refuses to start (exit 2). The command line is parsed by lib/cli.mjs.
//
// --dev turns on the dev-only features (the X-MP-Root header, tests/harness/, /__dev/ref/<name>/,
// /__dev/fault) and the dev guards: it refuses to start unless HOST is a loopback address, and it answers only requests
// whose Host header is localhost, 127.0.0.1 or [::1] with the server's own port (DNS rebinding). Without --dev none of
// those features exist.
//
// With --dev, sw.js, version.json and src/version.js are served as a stamp of the files on disk would write them (lib/live.mjs),
// when tools/stamp.mjs is beside this server's folder; the start lines then name the build.
//
// An optional module, server/routes/reminders.mjs (v1.8), is mounted before the server listens if the file exists, found
// from this file's own location (lib/modules.mjs). The feedback route (v1.9.1, lib/feedback-proxy.mjs) is part of the
// server and mounted the same way, from the FEEDBACK_ settings; without its key it is off. SIGTERM and SIGINT shut down in order (lib/lifecycle.mjs) and print
// "mp-server: stopped". --new-key hands the rest of the command line to server/lib/keys.mjs (v1.8) and starts no server.
//
// Logging: no access log. Start lines (mode, root, port, url, the dev features), the shutdown line, start-up errors, and
// error lines made of a fixed message and at most an error's code or name (lib/log.mjs). lib/feedback-proxy.mjs prints its
// own lines (a wrong setting, a report not delivered), none with a value of a setting or a request.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/cli.mjs';
import { createMpServer } from './lib/create-server.mjs';
import { isLoopbackAddress } from './lib/devguard.mjs';
import { mountFeedback } from './lib/feedback-proxy.mjs';
import { createLive } from './lib/live.mjs';
import { installShutdown } from './lib/lifecycle.mjs';
import { errorLabel } from './lib/log.mjs';
import { loadReminders } from './lib/modules.mjs';

/** Print what is pending on both streams, then exit (process.exit alone can cut off a pipe). */
async function flushAndExit(code) {
  await Promise.all([process.stdout, process.stderr].map((s) => new Promise((resolve) => s.write('', resolve))));
  process.exit(code);
}

async function fail(message, code = 2) {
  console.error(`mp-server: ${message}`);
  await flushAndExit(code);
}

const KEYS_URL = new URL('./lib/keys.mjs', import.meta.url);
const REMINDERS_URL = new URL('./routes/reminders.mjs', import.meta.url);

/** --new-key <label> [args...]: server/lib/keys.mjs (v1.8) does the work. Starts no server and prints no start line. */
async function newKey({ label, args }) {
  if (!fs.existsSync(fileURLToPath(KEYS_URL))) {
    return fail('--new-key needs server/lib/keys.mjs, which arrives with reminders in v1.8');
  }
  let code;
  try {
    const { runNewKey } = await import(KEYS_URL.href);
    code = await runNewKey(label, { env: process.env, stdout: process.stdout, stderr: process.stderr, args });
  } catch (err) {
    return fail(`--new-key failed (${errorLabel(err, 'Error')})`, 1);
  }
  return flushAndExit(Number.isInteger(code) ? code : 1);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2), process.env);
  if (!parsed.ok) return fail(parsed.usage);
  const { opts } = parsed;
  if (opts.newKey) return newKey(opts.newKey);

  const root = opts.root ? path.resolve(opts.root) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return fail(`root is not a folder: ${root}`);

  // The optional module is mounted before the server listens; a failure to load it never stops the site (modules.mjs).
  const { mounted, close: closeReminders } = await loadReminders({ url: REMINDERS_URL, env: process.env });
  const closers = closeReminders ? [closeReminders] : [];
  const closeModules = async () => {
    for (const close of closers) await Promise.resolve().then(close).catch(() => {});
  };
  const failAndClose = async (message, code) => {
    await closeModules();
    return fail(message, code);
  };

  // No file and no timer: there is nothing of it to close.
  const feedback = mountFeedback(process.env);

  const live = opts.dev ? await createLive(root) : null;

  let mp;
  try {
    mp = createMpServer({ root, dev: opts.dev, host: opts.host, cspMode: opts.cspMode, reminders: mounted, feedback, live });
  } catch (err) {
    return failAndClose(err.message);
  }
  const { server } = mp;

  let listening = false;
  server.on('error', (err) => {
    if (!listening) return failAndClose(`cannot listen on ${opts.host}:${opts.port}: ${errorLabel(err, 'Error')}`, 1);
    console.error(`mp-server: server error (${errorLabel(err, 'Error')})`);
  });
  server.listen(opts.port, opts.host, () => {
    listening = true;
    const { address, port } = server.address();
    if (opts.dev && !isLoopbackAddress(address)) {
      server.close();
      return failAndClose(`--dev bound to ${address}, which is not a loopback address; refusing to serve`, 1);
    }
    console.log(`mp-server (${opts.dev ? 'dev' : 'production'} mode)`);
    console.log(`root: ${mp.root}`);
    const stamped = live?.current();
    if (stamped) console.log(`build: ${stamped.build}`);
    console.log(`port: ${port}`);
    console.log(`url: http://${address.includes(':') ? `[${address}]` : address}:${port}/`);
    if (opts.dev) console.log('dev-only features on: X-MP-Root header, tests/harness/, /__dev/ref/<name>/, /__dev/fault');
  });

  installShutdown({ server, closers });
}

main().catch((err) => {
  console.error(`mp-server: failed to start (${errorLabel(err, 'Error')})`);
  process.exit(1);
});
