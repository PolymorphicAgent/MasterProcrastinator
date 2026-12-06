// Shutdown (v1.1.5, brief item 10). No side effects when imported: installShutdown() adds the signal handlers.
//
// On the first SIGTERM or SIGINT: stop accepting (server.close()), close idle connections, wait for open responses at most
// `drainMs` (5 s), then close the rest; then call each mounted module's close() (it may return a promise, which is awaited;
// a throw is caught and logged, and the others still run); then print `mp-server: stopped` on stdout and exit 0 (1 if a
// close() failed). The whole sequence has a `deadlineMs` (8 s) deadline, shorter than compose's stop_grace_period (10 s):
// past it the server prints `mp-server: stopped (deadline)` and exits 1. A second signal during shutdown is ignored.
// The line comes after every close(), so its absence in the container log means the shutdown flush did not run.
//
// Everything that touches the process is an option (exit, the signal source, the streams, the deadlines), so the test
// uses a fake exit and short deadlines.

import { errorLabel } from './log.mjs';

export const DRAIN_MS = 5000;
export const DEADLINE_MS = 8000;
const POLL_MS = 50;
const FLUSH_MS = 500;

/**
 * server: the http.Server. closers: an array of functions (or a function returning one, read at shutdown) that close the
 * mounted modules, each possibly async. exit(code), signals (anything with on/off, default process), stdout and stderr
 * (anything with write) default to the process's own.
 * Returns { shutdown, done, dispose }: shutdown() starts the sequence (the first call only; later calls and signals get the
 * same promise and do nothing more), `done` is that promise (resolved after exit() was called, null until it starts), and
 * dispose() removes the signal handlers.
 */
export function installShutdown({
  server,
  closers = [],
  exit = (code) => process.exit(code),
  signals = process,
  drainMs = DRAIN_MS,
  deadlineMs = DEADLINE_MS,
  stdout = process.stdout,
  stderr = process.stderr,
}) {
  let started = null;

  function run() {
    let finished = false;
    let deadlineTimer;
    let poll;
    let drainTimer;
    let resolveDone;
    const done = new Promise((resolve) => (resolveDone = resolve));

    // Print the shutdown line, then exit once it is flushed (or after FLUSH_MS, if the stream never says). Only the first
    // call counts: the deadline and the normal end can't both print.
    const finish = (line, code) => {
      if (finished) return;
      finished = true;
      clearTimeout(deadlineTimer);
      clearInterval(poll);
      clearTimeout(drainTimer);
      let went = false;
      const go = () => {
        if (went) return;
        went = true;
        exit(code);
        resolveDone();
      };
      try {
        stdout.write(`${line}\n`, go);
      } catch {
        go();
      }
      setTimeout(go, FLUSH_MS).unref?.();
    };

    const sequence = async () => {
      // 1. stop accepting, close idle connections, wait for the open responses (at most drainMs), then close the rest.
      await new Promise((resolve) => {
        poll = setInterval(() => server.closeIdleConnections?.(), POLL_MS);
        drainTimer = setTimeout(() => server.closeAllConnections?.(), drainMs);
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
        server.closeIdleConnections?.();
      });
      clearInterval(poll);
      clearTimeout(drainTimer);

      // 2. every module's close(), in order; a failure is logged and the others still run.
      let failed = false;
      for (const close of typeof closers === 'function' ? closers() : closers) {
        if (finished) return;
        try {
          await close();
        } catch (err) {
          failed = true;
          stderr.write(`mp-server: module close failed (${errorLabel(err)})\n`);
        }
      }

      // 3. the line that says the flush ran, and the exit code.
      finish('mp-server: stopped', failed ? 1 : 0);
    };

    deadlineTimer = setTimeout(() => finish('mp-server: stopped (deadline)', 1), deadlineMs);
    sequence().catch((err) => {
      stderr.write(`mp-server: shutdown failed (${errorLabel(err)})\n`);
      finish('mp-server: stopped', 1);
    });
    return done;
  }

  const shutdown = () => (started ??= run());
  const handlers = ['SIGTERM', 'SIGINT'].map((sig) => [sig, () => void shutdown()]);
  for (const [sig, fn] of handlers) signals.on(sig, fn);

  return {
    shutdown,
    get done() {
      return started;
    },
    dispose() {
      for (const [sig, fn] of handlers) signals.off(sig, fn);
    },
  };
}
