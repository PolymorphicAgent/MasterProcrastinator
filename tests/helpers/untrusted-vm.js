// Loads classic's js/untrusted.js into a vm context for the unit tests (v1.1.3). The file is pure: it needs no DOM and no global
// but `URL`, which the context is given. Anything the file would reach for that isn't given fails the test with a ReferenceError.
//
//   const u = loadUntrusted();
//   u.renderDescription('see https://example.org.');   // a string made in the context
//   u.sniffFileType(Uint8Array.of(0x89, 0x50, ...));   // a head built outside the context works too
//
// untrusted.js is read through paths.js (classicPath), like every test that reads classic's files.

import fs from 'node:fs';
import vm from 'node:vm';
import { classicPath } from './paths.js';

export function loadUntrusted() {
  const ctx = vm.createContext({ URL });
  vm.runInContext(fs.readFileSync(classicPath('js', 'untrusted.js'), 'utf8'), ctx, { filename: 'js/untrusted.js' });
  const call = (name) => (...args) => {
    ctx.__args = args;
    return vm.runInContext(`${name}(...__args)`, ctx);
  };
  return {
    ctx,
    escapeHTML: call('escapeHTML'),
    isSafeLinkURL: call('isSafeLinkURL'),
    trimBareURL: call('trimBareURL'),
    renderDescription: call('renderDescription'),
    markdownListItems: call('markdownListItems'),
    sniffFileType: call('sniffFileType'),
    fileKind: call('fileKind'),
    isSafeImageKind: call('isSafeImageKind'),
    pillBlobType: call('pillBlobType'),
  };
}
