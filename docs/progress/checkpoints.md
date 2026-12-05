# Checkpoint log

Format: roadmap §2.8. The parent records each owner event in the agent memory note at once, and here in the next
commit on an open branch, so it reaches `main` with the next merge.

| CP | Commit deployed | Deployed on | Signed off on | Fix versions | Notes |
|---|---|---|---|---|---|

## Before CP-1

- **2026-12-05, the drain:** the owner reports the `Cache-Control: no-cache` headers set. The parent's check at
  14:07 UTC found them **not yet in effect**: `/` and `/index.html` send no `Cache-Control` at all, and the files under
  `js/`, `css/` and `img/` send Cloudflare's `max-age=14400`. The 7 days before CP-1 count from the first check that
  sees `no-cache` on every response.
- **2026-12-05, the SRI pin:** approved by the owner. The parent prepared the two tag lines (three.js 0.149.0 and
  marked 15.0.12):
  - jsDelivr's bytes have the same sha384 as the files in the npm tarballs, whose sha512 matches the registry's
    `dist.integrity`;
  - the unversioned marked URL that the live site loads serves the same 15.0.12 bytes, so the pin changes nothing
    users get;
  - a patched copy of `8a5ced6` booted fully in headless Chromium, Firefox and WebKit, the same as the unpatched copy,
    and a copy with a wrong hash was blocked in all three.

  Not applied yet. The parent checks the live site once it is.
