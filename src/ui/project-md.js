// The project's own Markdown (roadmap section 3, Trusted Types; v1.3.3, the brief's item 12): `ABOUT.md` and the new app's notes
// (`version-readmes/<minor>.md`), rendered by the vendored `marked` and put in the page through the one Trusted Types policy `mp-md`.
// **This is the one module that creates that policy and the one file of `src/` that holds an HTML sink** (`core-greps.test.js`).
// User text never comes here: a task's text goes through `src/core/markdown.js`, which gives tokens, never HTML.
//
//   checkProjectMarkdown(text)                       the problems, [] when none (a `<`, an image, a link that is not http, https or relative)
//   projectMarkdownToHTML(text, { headingOffset, dropTitle })   pure: the HTML string (Node runs it)
//   renderProjectMarkdown(doc, text, opts)           a `div.md-doc` for the page; refuses text with a problem (a TypeError, never the text)
//   fetchAbout(), fetchNotes(minor)                  the files, fetched from the page's own origin; a success is cached, a failure is not
//                                                    (a request with no answer within TEXT_DEADLINE_MS is a failure)
//
// The project ships these files, so a problem is a bug of the project (the callers say "unavailable"), not a user's input.

import { Marked } from '../../vendor/marked/15.0.12/lib/marked.esm.js';
import { NOTES_MINORS } from '../core/whatsnew.js';

export const POLICY_NAME = 'mp-md';
/** One file's deadline, over its body too (v1.7.0): a request that neither answers nor fails must still end. */
export const TEXT_DEADLINE_MS = 10_000;

let policy; // undefined until first use, then the policy or null (no Trusted Types in this engine)

/** The `mp-md` policy, created lazily and once per page (the CSP has no 'allow-duplicates'); module-private. */
function policyOf() {
  if (policy !== undefined) return policy;
  const tt = globalThis.trustedTypes;
  policy = tt !== undefined && tt !== null && typeof tt.createPolicy === 'function'
    ? tt.createPolicy('mp-md', { createHTML: (html) => html })
    : null;
  return policy;
}

function fail(fnName, what) {
  return new TypeError(`${fnName}: ${what}`);
}

/** Is this link destination one the project's files may hold: http, https, or a relative path with no scheme, entity or control character? */
function destinationProblem(href) {
  if (typeof href !== 'string') return true;
  if (/^https?:\/\//i.test(href)) return /[\s\u0000-\u001f\u007f\\]/.test(href);
  if (/[\s\u0000-\u001f\u007f\\&]/.test(href)) return true;
  return /^[^/?#]*:/.test(href); // a scheme (javascript:, data:, mailto:, ...) before any path
}

/** The problems of a project Markdown text, as short strings (never holding the text): [] when it is fit to render. */
export function checkProjectMarkdown(text) {
  if (typeof text !== 'string') throw fail('checkProjectMarkdown', 'text must be a string');
  const problems = [];
  if (text.includes('<')) problems.push('a "<" (raw HTML)');
  if (text.includes('![')) problems.push('an image');
  const marked = new Marked({ gfm: true, breaks: false });
  let bad = 0;
  marked.walkTokens(marked.lexer(text), (token) => {
    if ((token.type === 'link' || token.type === 'image') && destinationProblem(token.href)) bad += 1;
  });
  if (bad > 0) problems.push('a link destination that is not http, https or a relative path');
  return problems;
}

/** Pure: the HTML of `text`. `headingOffset` is added to each heading's depth (capped at 6); `dropTitle` drops a first depth-1 heading. */
export function projectMarkdownToHTML(text, { headingOffset = 0, dropTitle = false } = {}) {
  if (typeof text !== 'string') throw fail('projectMarkdownToHTML', 'text must be a string');
  if (!Number.isInteger(headingOffset) || headingOffset < 0 || headingOffset > 5) throw fail('projectMarkdownToHTML', 'headingOffset must be an integer from 0 to 5');
  if (typeof dropTitle !== 'boolean') throw fail('projectMarkdownToHTML', 'dropTitle must be a boolean');
  const marked = new Marked({
    gfm: true,
    breaks: false,
    hooks: {
      // Runs before walkTokens, so it sees the source depth. `parse()` is the one call that runs both (`lexer()` then `parser()` skips walkTokens).
      processAllTokens(tokens) {
        if (dropTitle) {
          const first = tokens.findIndex((t) => t.type !== 'space');
          if (first !== -1 && tokens[first].type === 'heading' && tokens[first].depth === 1) tokens.splice(first, 1);
        }
        return tokens;
      },
    },
    walkTokens(token) {
      if (token.type === 'heading') token.depth = Math.min(6, token.depth + headingOffset);
    },
  });
  return marked.parse(text);
}

/** A `div.md-doc` holding `text` as HTML; each link to another origin opens in a new tab with `rel="noopener noreferrer"`. */
export function renderProjectMarkdown(doc, text, opts = {}) {
  if (doc === null || typeof doc !== 'object' || typeof doc.createElement !== 'function') throw fail('renderProjectMarkdown', 'doc must be a document');
  if (checkProjectMarkdown(text).length > 0) throw fail('renderProjectMarkdown', 'text has a problem (see checkProjectMarkdown)');
  const html = projectMarkdownToHTML(text, opts);
  const root = doc.createElement('div');
  root.className = 'md-doc';
  const p = policyOf();
  root.innerHTML = p === null ? html : p.createHTML(html);
  const here = new URL(doc.baseURI).origin;
  for (const a of root.querySelectorAll('a[href]')) {
    if (new URL(a.getAttribute('href'), doc.baseURI).origin !== here) {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
  }
  return root;
}

const cache = new Map();

/** The text of a 200 from `request()`, cached under `key`; anything else rejects and is not cached. (Each `fetch(` below has a literal URL: core-greps.) */
async function cached(key, request) {
  if (cache.has(key)) return cache.get(key);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEXT_DEADLINE_MS);
  try {
    const res = await request(controller.signal);
    if (res.status !== 200) throw new Error('the file could not be loaded');
    const text = await res.text();
    cache.set(key, text);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/** The new app's About text. Rejects when the fetch fails; a failure is not cached. */
export function fetchAbout() {
  return cached('about', (signal) => fetch('ABOUT.md', { signal }));
}

/** The notes of a minor in `NOTES_MINORS`. A minor that is not one is a TypeError (thrown at once). */
export function fetchNotes(minor) {
  if (typeof minor !== 'string' || !NOTES_MINORS.includes(minor)) throw fail('fetchNotes', 'minor must be one of NOTES_MINORS');
  return cached(`notes:${minor}`, (signal) => fetch(`version-readmes/${minor}.md`, { signal }));
}

/** For the tests: forget the cached texts. */
export function forgetFetched() {
  cache.clear();
}
