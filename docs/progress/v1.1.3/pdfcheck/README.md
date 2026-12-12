# The PDF check (v1.1.3, brief item 10)

The parent's headed check behind B21's safe list (roadmap §7 v1.1.3, "PDF check"): does a PDF that classic opens in a new
tab, as an object URL of type `application/pdf`, render under classic's CSP (its `object-src 'none'` is inherited by the
new tab)? Run on 2026-12-07 in headed Chromium 156.0.8078.4 (Playwright's), against the main checkout of that day, served
by `server/mp-server.mjs --dev --port 0`. Copied here from the parent's scratchpad in v1.1.3's Finalize.

- `pdfcheck.mjs`: the script. It took the scratch folder as its argument; the main checkout's absolute path is replaced
  by a placeholder.
- `check.pdf`: the one-page PDF it opened ("MP PDF check: rendered").
- `result.json`: for each case, the opener's path and CSP, the new tab's URL and content type, and its console lines
  (the screenshot paths are reduced to file names).
- `popup-1.png`: classic under its CSP, the PDF opened with `window.open`. Chromium's PDF viewer shows the page.
- `popup-2.png`: classic under its CSP, the PDF opened by a link with `target=_blank rel=noopener`. The same.
- `popup-3.png`: the control, the `live1.0` copy served with no CSP, with `window.open`. The same.

Result: the PDF renders in all three cases, so PDF stays on B21's safe list. Firefox and WebKit were not checked (the
progress file's "Untestable here").
