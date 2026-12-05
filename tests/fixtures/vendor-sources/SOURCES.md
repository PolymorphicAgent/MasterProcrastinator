# Vendor sources for v1.1.1 (saved by the parent before v1.1.0's Build, 2026-12-05)

Committed on 2026-12-05 with the hand-off answers (branch `docs/owner-answers`), for v1.1.1's vendoring (roadmap §7
v1.1.1, §8). Dev-only, never served.

## npm registry metadata (`npm view <spec> dist --json`, each file is a JSON array with one object)

| File | Spec | dist.integrity (prefix) | unpackedSize |
|---|---|---|---|
| npm-view-three_0.149.0.json | three@0.149.0 | sha512-tohpUxPDht0qExRLD… | 30152079 |
| npm-view-marked_15.0.12.json | marked@15.0.12 | sha512-8dD6FusOQSrpv9Z1r… | 757923 |
| npm-view-_fontsource_inter_5.3.0.json | @fontsource/inter@5.3.0 | sha512-RofMylZmjlJEfELXe… | 4268538 |
| npm-view-_fontsource_share-tech-mono_5.3.0.json | @fontsource/share-tech-mono@5.3.0 | sha512-hVEzVCzEid/fBfhgg… | 41156 |

The four tarballs are in the npm cache (`npm cache add`, verified with `npm cache verify`). v1.1.1 copies each
tarball out of the cache with
`npm pack <dist.tarball URL> --offline --allow-remote=all --pack-destination <a new folder outside the worktree>`
(checked 2026-12-05; each tarball's sha512 matched the saved `dist.integrity`), checks its sha512 against the saved
`integrity` before unpacking it with `tar -xzf` in that folder, and copies only the listed files (roadmap v1.1.1). `npm pack <spec> --offline` fails under npm 12 (ENOTCACHED: the cached packument is the full
document from `npm view`), and a tarball URL needs `--allow-remote=all` (EALLOWREMOTE otherwise).

## Google Fonts CSS (`google-fonts/`)

- URL: `https://fonts.googleapis.com/css2?family=Share+Tech+Mono&family=Inter:wght@400;600;800&display=swap`
  (the same families and weights classic's `index.html` requests).
- User-Agent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36`
  (Chrome 156, the version Playwright 1.64.1 bundles).
- Fetched 2026-12-05 09:41 UTC, HTTP 200, `text/css`. `css2.css` is the body, `response-headers.txt` the headers.
- Contents: 22 `@font-face` rules, all `format('woff2')` with a `unicode-range`:
  - Inter 400, 600 and 800, each in 7 subsets (cyrillic-ext, cyrillic, greek-ext, greek, vietnamese, latin-ext, latin);
  - Share Tech Mono 400, latin only.
