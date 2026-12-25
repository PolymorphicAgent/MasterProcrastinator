// Sites as a deploy would leave them, for the service worker's tests and the deploy checks (v1.7.1). Node only. A site is a copy
// of the shipped files (the allowlist's listSiteFiles of this checkout), changed as the test wants, with the stamped texts of
// tools/stamp.mjs' stampedFiles written over it. Never stamp(): it refuses a lower version (a rollback), and the committed
// sw.js holds a placeholder or a stale block until Finalize. So a test that needs a good precache list takes it from here, and
// none compares hashes with the committed tree.
//
//   writeSite(dest, { version, change, worker, harness, killSW })  -> { root, version, build }
//     dest      a folder that does not exist or is empty (in testInfo.outputPath() or a temporary folder)
//     version   default: this checkout's version.json
//     change    (root) => void, run on the copy before it is stamped: the edit that makes another build
//     worker    false: a site without sw.js (the server then answers /sw.js with the tombstone)
//     harness   true: tests/harness/ too (served with --dev)
//     killSW    the stamp's --kill-sw
//   await deploy(swServer, dest, options)   writeSite, then the fixture's server is restarted on it (the same port)
//   stampedRepo(dest, { version, killSW })  -> { root, script }: what check-host takes as --repo and can serve: copyServer(dest),
//     the first file under each private directory (the files its private-path probes name) and the stamped texts over them.
//     killSW default: this checkout's own version.json, as --dev serves it, so the two agree on a tree stamped with --kill-sw
//   await writeRef(dest, name, { cwd })  -> { root, hash, script }: the whole tree of an old commit (a name of gitref.mjs' REF_MAP,
//     'cp2b' is the tag v1.3) as files in `dest`, through createRefStore (nothing of it is executed or rewritten). `script` is that
//     tree's own server: swServer.restart({ script }) puts an older deploy on the test's port (v1.7.2). Throws, naming the tag,
//     when this clone doesn't have it. `cwd` is the repository asked (default: this checkout).

import fs from 'node:fs';
import path from 'node:path';
import { DEV_ONLY, listSiteFiles } from '../../server/lib/allowlist.mjs';
import { REF_MAP, createRefStore } from '../../server/lib/gitref.mjs';
import { buildPrivateProbes, firstFileUnder } from '../../tools/check-host.mjs';
import { readStamp, stampedFiles } from '../../tools/stamp.mjs';
import { REPO_ROOT, copyServer } from './mpserver.js';

const repoVersion = () => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'version.json'), 'utf8')).version;

function copyFile(rel, dest) {
  const to = path.join(dest, ...rel.split('/'));
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, ...rel.split('/')), to);
}

function filesUnder(rel) {
  return fs.readdirSync(path.join(REPO_ROOT, ...rel.split('/')), { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return filesUnder(`${rel}/${e.name}`);
    return e.isFile() ? [`${rel}/${e.name}`] : [];
  });
}

/** Write the stamped texts of the tree at `root` over it, and tell its build. */
function writeStamp(root, version, killSW) {
  const files = stampedFiles(root, version, { killSW });
  for (const [rel, text] of Object.entries(files)) {
    const to = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, text);
  }
  return JSON.parse(files['version.json']).build;
}

export function writeSite(dest, { version = repoVersion(), change, worker = true, harness = false, killSW = false } = {}) {
  fs.mkdirSync(dest, { recursive: true });
  if (fs.readdirSync(dest).length > 0) throw new Error(`writeSite: ${dest} is not empty`);
  for (const rel of listSiteFiles(REPO_ROOT)) {
    if (rel !== 'sw.js' || worker) copyFile(rel, dest);
  }
  if (harness) for (const rel of filesUnder('tests/harness')) copyFile(rel, dest);
  change?.(dest);
  const build = writeStamp(dest, version, killSW);
  return { root: dest, version, build };
}

export async function deploy(swServer, dest, options = {}) {
  const site = writeSite(dest, options);
  await swServer.restart({ root: site.root });
  return site;
}

export async function writeRef(dest, name, { cwd = REPO_ROOT } = {}) {
  fs.mkdirSync(dest, { recursive: true });
  if (fs.readdirSync(dest).length > 0) throw new Error(`writeRef: ${dest} is not empty`);
  const copy = await createRefStore(cwd).get(name);
  if (copy === null) {
    const { tag, commit } = REF_MAP[name] ?? {};
    const what = tag ? `the tag ${tag} (git fetch --tags)` : commit ? `the commit ${commit}` : 'a name of REF_MAP';
    throw new Error(`writeRef: no tree for "${name}": this clone needs ${what}`);
  }
  for (const [rel, bytes] of copy.files) {
    const to = path.join(dest, ...rel.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, bytes);
  }
  return { root: dest, hash: copy.hash, script: path.join(dest, 'server', 'mp-server.mjs') };
}

export function stampedRepo(dest, { version = repoVersion(), killSW = readStamp(REPO_ROOT).killSW === true } = {}) {
  const script = copyServer(dest);
  // The directory probes of check-host end in "/"; each names a private directory, whose first file is probed too.
  for (const { path: probe } of buildPrivateProbes(REPO_ROOT, DEV_ONLY)) {
    if (!probe.endsWith('/')) continue;
    const file = firstFileUnder(REPO_ROOT, probe.slice(1, -1));
    if (file) copyFile(file, dest);
  }
  writeStamp(dest, version, killSW);
  return { root: dest, script };
}
