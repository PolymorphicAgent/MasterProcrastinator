// The live stamped files of --dev (v1.7.1). The committed sw.js, version.json and src/version.js are stale or a placeholder on
// every branch until Finalize, so a dev server serves them as tools/stamp.mjs' stampedFiles would write them for the files on
// disk, with the version and killSW of the root's own version.json. Nothing is written. Production never loads this module's
// tool: only mp-server.mjs calls createLive, and only with --dev.
//
// The tool is imported from the server's own location, not from the served root. Without it (the image, a copy of server/ and
// the shipped files) createLive gives null, and the server sends the disk's files. The same holds, per request, while the root
// has no well-formed pair of stamped files or no marked sw.js.
//
// What was made is kept by a stat signature of the shipped files, looked at on every request for one of the three files, so an
// edit shows at the next request.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listSiteFiles } from './allowlist.mjs';
import { errorLabel } from './log.mjs';
import { findBlock } from './swblock.mjs';

export const STAMP_TOOL_URL = new URL('../../tools/stamp.mjs', import.meta.url);
/** The root-relative paths that are served live. */
export const LIVE_FILES = Object.freeze(['sw.js', 'version.json', 'src/version.js']);

const fileIn = (root, file) => path.join(root, ...file.split('/'));

/** Every shipped file's path, size and times: it changes when a file is added, removed or edited. */
function signatureOf(root) {
  return listSiteFiles(root)
    .map((file) => {
      const st = fs.statSync(fileIn(root, file));
      return `${file}\0${st.size}\0${st.mtimeMs}\0${st.ctimeMs}`;
    })
    .join('\n');
}

/** { build, files: Map path -> Buffer } for the tree at `root`, or null where the disk's files are to be served. */
function make(root, { readStamp, stampedFiles }) {
  // A linked sw.js is not listed: the server's own rule for /sw.js refuses it too.
  if (!listSiteFiles(root).includes('sw.js')) return null;
  const read = readStamp(root);
  if (read.problem) return null;
  if (findBlock(fs.readFileSync(fileIn(root, 'sw.js'), 'utf8')).problem) return null;
  const texts = stampedFiles(root, read.version, { killSW: read.killSW });
  return {
    build: JSON.parse(texts['version.json']).build,
    files: new Map(LIVE_FILES.map((file) => [file, Buffer.from(texts[file], 'utf8')])),
  };
}

/**
 * Resolves { current() } for the served folder `root`, or null when the stamp tool isn't there. current() gives
 * { build, files } as the files are now (the same object until one of them changes), or null. It never throws.
 * `toolUrl` is for tests.
 */
export async function createLive(root, { toolUrl = STAMP_TOOL_URL } = {}) {
  if (!fs.existsSync(fileURLToPath(toolUrl))) return null;
  let tool;
  try {
    tool = await import(toolUrl.href);
  } catch (err) {
    console.error(`mp-server: live stamped files are off (${errorLabel(err, 'Error')})`);
    return null;
  }
  let held = null; // { signature, value }
  return {
    current() {
      try {
        const signature = signatureOf(root);
        if (held?.signature !== signature) {
          held = { signature, value: null }; // a tree that can't be stamped is tried, and reported, once
          held.value = make(root, tool);
        }
        return held.value;
      } catch (err) {
        console.error(`mp-server: live stamped files are off (${errorLabel(err, 'Error')})`);
        return null;
      }
    },
  };
}
