// The command line of server/mp-server.mjs, as a pure function (v1.1.5, brief item 11). No side effects when imported: it
// never prints and never exits, so tests call it directly and mp-server.mjs decides what to do with the answer.
//
//   parseArgs(argv, env) -> { ok: true, opts } | { ok: false, usage }
//
// `usage` is the whole text after "mp-server: " (the reason, then the usage line); mp-server.mjs prints it and exits 2.
//
//   node server/mp-server.mjs [--dev] [--port N] [--host ADDR] [--root DIR]
//   node server/mp-server.mjs --new-key <label> [args...]
//
// Environment: PORT and HOST are the defaults of --port and --host. Unset means absent OR empty (compose interpolation and
// .env files give empty strings), so PORT='' is 8080 and HOST='' is 127.0.0.1. CSP_MODE is read here too (headers.mjs).
//
// --new-key must be the first argument (also --new-key=<label>) and needs a label. It starts no server: every argument
// after the label is handed, unparsed, to server/lib/keys.mjs's runNewKey (v1.8), which owns their usage errors. The
// environment is not validated for it (PORT and CSP_MODE mean nothing there).

import { parseCspMode } from './headers.mjs';

export const USAGE = 'usage: node server/mp-server.mjs [--dev] [--port N] [--host ADDR] [--root DIR]';
export const NEW_KEY_USAGE = 'usage: node server/mp-server.mjs --new-key <label> [arguments for the key tool]';

export const DEFAULT_PORT = '8080';
export const DEFAULT_HOST = '127.0.0.1';

const unset = (value) => value === undefined || value === null || value === '';

const bad = (message, usage = USAGE) => ({ ok: false, usage: `${message}\n${usage}` });

/** Split "--flag=value" into [flag, value]; anything else is [arg, undefined]. */
function splitFlag(arg) {
  const eq = arg.startsWith('--') ? arg.indexOf('=') : -1;
  return eq === -1 ? [arg, undefined] : [arg.slice(0, eq), arg.slice(eq + 1)];
}

export function parseArgs(argv, env = {}) {
  if (argv.length > 0) {
    const [flag, inline] = splitFlag(argv[0]);
    if (flag === '--new-key') {
      const label = inline ?? argv[1];
      if (unset(label)) return bad('--new-key needs a label', NEW_KEY_USAGE);
      return { ok: true, opts: { newKey: { label, args: argv.slice(inline === undefined ? 2 : 1) } } };
    }
  }

  const opts = {
    dev: false,
    port: unset(env.PORT) ? DEFAULT_PORT : env.PORT,
    host: unset(env.HOST) ? DEFAULT_HOST : env.HOST,
    root: null,
    cspMode: 'enforce',
    newKey: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const [flag, inline] = splitFlag(arg);
    if (flag === '--dev') opts.dev = true;
    else if (flag === '--port' || flag === '--host' || flag === '--root') {
      const v = inline ?? argv[++i];
      if (v === undefined) return bad(`${flag} needs a value`);
      opts[flag.slice(2)] = v;
    } else if (flag === '--new-key') return bad('--new-key must be the first argument', NEW_KEY_USAGE);
    else return bad(`unknown argument ${JSON.stringify(arg)}`);
  }
  const port = Number(opts.port);
  if (!/^\d+$/.test(String(opts.port)) || port > 65535) return bad(`invalid port ${JSON.stringify(opts.port)}`);
  opts.port = port;
  const csp = parseCspMode(env.CSP_MODE);
  if (!csp.ok) return bad(csp.usage);
  opts.cspMode = csp.mode;
  return { ok: true, opts };
}
