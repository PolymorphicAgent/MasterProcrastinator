// The /v1/ page (v1.3.9, brief item 5): what the server answers when a request under /v1/ ends in a 404 or a 5xx, so that a
// classic page that can't be had always offers the way back to the new version. Pure: no I/O, no state. create-server.mjs
// sends it under the classic CSP; tools/check-host.mjs compares the bytes the host delivers with this constant.
//
// The page is the server's, not a classic file, and it loads nothing: no script, no form, no <base>, no <meta http-equiv> (a
// refresh would be a redirect, and classic never redirects, D26), no element with a source and no url() in its one style.
// Its only tags are html, head, meta (charset, viewport), title, style, body, h1, p and one a. The link is root-absolute on
// purpose: the page must work at any depth under /v1/.

/** Where the page's one link leads: the root, in the new version, whatever the browser has chosen (a `?v2` load). */
export const V1_PAGE_LINK_HREF = '/?v2';

/** The link's text. */
export const V1_PAGE_LINK_TEXT = 'Open the new version';

/** The page's bytes, as text (all ASCII). */
export const V1_PAGE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Master Procrastinator</title>
<style>
html { background: #0b0f1a; color: #e8ecf4; font: 16px/1.5 "Share Tech Mono", ui-monospace, Menlo, Consolas, monospace; }
body { max-width: 34rem; margin: 15vh auto 0; padding: 0 1.25rem; }
h1 { font-size: 1.4rem; font-weight: 400; margin: 0 0 1rem; }
p { margin: 0 0 1.5rem; color: #b8c0d4; }
a { display: inline-block; padding: 0.6rem 1.1rem; border-radius: 10px; background: #2563eb; color: #ffffff; text-decoration: none; }
a:focus-visible { outline: 3px solid #e8ecf4; outline-offset: 3px; }
</style>
</head>
<body>
<h1>The classic version isn't available right now</h1>
<p>This page of the classic version couldn't be loaded. Your tasks are safe in this browser.</p>
<p><a href="${V1_PAGE_LINK_HREF}">${V1_PAGE_LINK_TEXT}</a></p>
</body>
</html>
`;
