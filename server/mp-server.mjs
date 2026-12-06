#!/usr/bin/env node
// Master Procrastinator static server (dev grade, v1.1.0). Node only, no dependencies.
//
//   node server/mp-server.mjs [--dev] [--port N] [--host ADDR] [--root DIR]
//
// It serves the folder that contains its own server/ directory (the checkout it runs from), or --root DIR, and prints
// its absolute root and port when it starts. --port 0 picks a free port. HOST and PORT environment variables are the
// defaults for --host and --port. CSP_MODE=report-only (default and "enforce": the enforced policy) is the emergency
// switch that sends the Content-Security-Policy as Report-Only; any other non-empty value refuses to start (exit 2).
//
// --dev turns on the dev-only features (the X-MP-Root header, tests/harness/, /__dev/ref/<name>/) and the dev guards:
// it refuses to start unless HOST is a loopback address, and it answers only requests whose Host header is localhost,
// 127.0.0.1 or [::1] with the server's own port (DNS rebinding). Without --dev none of those features exist.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLoopbackAddress } from './lib/devguard.mjs';
import { createMpServer } from './lib/create-server.mjs';
import { parseCspMode } from './lib/headers.mjs';

const USAGE = 'usage: node server/mp-server.mjs [--dev] [--port N] [--host ADDR] [--root DIR]';

function fail(message, code = 2) {
  console.error(`mp-server: ${message}`);
  process.exit(code);
}

function parseArgs(argv, env) {
  const opts = { dev: false, port: env.PORT ?? '8080', host: env.HOST ?? '127.0.0.1', root: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const value = () => {
      const v = inline ?? argv[++i];
      if (v === undefined) fail(`${flag} needs a value\n${USAGE}`);
      return v;
    };
    if (flag === '--dev') opts.dev = true;
    else if (flag === '--port') opts.port = value();
    else if (flag === '--host') opts.host = value();
    else if (flag === '--root') opts.root = value();
    else fail(`unknown argument ${JSON.stringify(arg)}\n${USAGE}`);
  }
  const port = Number(opts.port);
  if (!/^\d+$/.test(String(opts.port)) || port > 65535) fail(`invalid port ${JSON.stringify(opts.port)}\n${USAGE}`);
  opts.port = port;
  const csp = parseCspMode(env.CSP_MODE);
  if (!csp.ok) fail(`${csp.usage}\n${USAGE}`);
  opts.cspMode = csp.mode;
  return opts;
}

const opts = parseArgs(process.argv.slice(2), process.env);
const root = opts.root ? path.resolve(opts.root) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) fail(`root is not a folder: ${root}`);

let mp;
try {
  mp = createMpServer({ root, dev: opts.dev, host: opts.host, cspMode: opts.cspMode });
} catch (err) {
  fail(err.message);
}
const { server } = mp;

server.on('error', (err) => fail(`cannot listen on ${opts.host}:${opts.port}: ${err.message}`, 1));
server.listen(opts.port, opts.host, () => {
  const { address, port } = server.address();
  if (opts.dev && !isLoopbackAddress(address)) {
    server.close();
    fail(`--dev bound to ${address}, which is not a loopback address; refusing to serve`, 1);
  }
  console.log(`mp-server (${opts.dev ? 'dev' : 'production'} mode)`);
  console.log(`root: ${mp.root}`);
  console.log(`port: ${port}`);
  console.log(`url: http://${address.includes(':') ? `[${address}]` : address}:${port}/`);
  if (opts.dev) console.log('dev-only features on: X-MP-Root header, tests/harness/, /__dev/ref/<name>/');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
