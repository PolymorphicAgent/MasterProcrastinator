# Deploying Master Procrastinator on the homelab

This folder puts `server/mp-server.mjs` (v1.1.5) in a container on the homelab, behind the Cloudflare tunnel, serving
`todo.polimorph.dev`. The image holds Node and the allowlisted site files and nothing else (`deploy/Dockerfile`), runs as
user 1000:1000 with a read-only root and no capabilities, and mounts one writable folder, the data folder. Only the
reminders (v1.8) keep anything in it, their one file `reminders.json`; it is mounted even while they are off. From v1.9.1
the server can also hand feedback reports to Folio's service on the same host ("Feedback (v1.9.1)"); it keeps none of them.

Every command below is run **from the repository root** (the checkout), as `docker compose -f deploy/docker-compose.mp.yml
...`: the compose file reads `deploy/.env` and resolves its relative paths from `deploy/`. Every `-v` host path below is
absolute or starts with `"$PWD"`, on purpose: a relative one would be resolved from `deploy/` and Docker would create an
empty folder there instead of failing.

The site is a static site with no build step: a deploy is a `git checkout` of one commit and a rebuild of the image.

## Requirements

- A Linux host with Docker Engine, the Compose plugin and git, and access to Docker Hub for the base image
  (`node:24.22.3-trixie-slim`, pulled at the first build). No Node, npm or Playwright is needed on the host: the checks
  below run in a Node container from the checkout.
- The Cloudflare tunnel (cloudflared) already running on the host, as a container on the host network
  (`network_mode: host`), so it cannot resolve container names. The compose file publishes the port on the host's
  loopback only (`127.0.0.1:8385`), and cloudflared reaches it at `http://127.0.0.1:8385`. The server has no write
  timeout (v1.1.5), so the port is never published on `0.0.0.0` or `::`: the LAN and the internet can't reach it.
- A Cloudflare zone with `todo.polimorph.dev` on the tunnel. The zone also serves other sites, so every Cloudflare
  setting below is scoped to this hostname.
- Root rights (sudo) for creating the data folder and giving it to 1000:1000, the container's user.
- For reminders (v1.8) only: outbound HTTPS from the container to the ntfy server (`https://ntfy.sh` unless `NTFY_SERVER`
  names another).
- For feedback (v1.9.1) only: Folio's feedback service, on the same host, joined to the network this compose file makes.

## Setup

1. **Clone on the Linux host.** Never a copied Windows tree: CRLF files fail `check-host`'s byte comparison ("line endings
   only"). Then check out the commit the parent names (the tag `v1.1` exists only after the owner has signed off CP-1):

   ```sh
   git clone <the repository> mp && cd mp
   git checkout <the commit the parent names>
   ```

2. **Settings.** Copy the example and leave it as it is unless you changed the data folder. Reminders and feedback stay off:

   ```sh
   cp deploy/.env.example deploy/.env
   chmod 600 deploy/.env
   ```

   The copy can later hold the ntfy token: keep it private and never commit it.

3. **The tunnel's service URL.** The compose file needs no edit. In the Cloudflare Zero Trust dashboard, set the service of
   the tunnel's public hostname (`todo.polimorph.dev`, and the temporary hostname below) to `http://127.0.0.1:8385` (the
   port the compose file publishes on the host's loopback, for the container's `8080`).

4. **The data folder.** It is outside the checkout, and the compose file's bind mount fails `up` if it doesn't exist
   (`create_host_path: false`), instead of Docker creating it empty and owned by root:

   ```sh
   sudo mkdir -p /mnt/sata512/mp/data && sudo chown 1000:1000 /mnt/sata512/mp/data
   ```

   `/mnt/sata512/mp/data` is `MP_DATA_DIR` in `deploy/.env.example`. A different folder means changing both that line and these
   two commands. Without `MP_DATA_DIR` the compose file falls back to `deploy/data/`, which is inside the checkout, where
   `git clean -x` and a fresh clone delete it: don't rely on that.

5. **Optional: pin the base image's digest.** The Dockerfile pins the base by its exact tag. The tag's multi-architecture
   index digest couldn't be fetched when the file was written; at the first build, `docker buildx imagetools inspect
   node:24.22.3-trixie-slim` prints it, and your choice is to append `@sha256:...` to the `FROM` line (the checks accept
   either form; commit the change).

6. **Build and start:**

   ```sh
   docker compose -f deploy/docker-compose.mp.yml up -d --build
   docker compose -f deploy/docker-compose.mp.yml ps
   ```

   `ps` shows `mp` as `(health: starting)` first, then `healthy` (the compose file's healthcheck asks `/api/health` every
   30 seconds, with a 10-second start period). On Docker Engine 25 or later the first probe runs about 5 seconds after
   start (`start_interval`'s default), so `healthy` shows after about 5 seconds; on an older engine the first probe runs
   one interval after start, so `healthy` shows after about 30 seconds. Both are normal; only `unhealthy` is a fault.
   The image is only ever built from this checkout (`pull_policy: build`); there is nothing to pull but the base image.

## The pre-checks (before the cutover)

Run both from the repository root on the homelab host: `tools/` is not in the image. Each prints one line per check
(`ok`, `FAIL` or `warn`, the check's id and a detail) and a summary, and exits 0 only if nothing failed.

1. **The server, from the outside** (`check-host`, origin mode). It runs in the Dockerfile's base image with the checkout
   mounted read-only, on the host network, where it reaches the published loopback port:

   ```sh
   docker run --rm --network host -v "$PWD":/repo:ro node:24.22.3-trixie-slim node /repo/tools/check-host.mjs --origin http://127.0.0.1:8385 --repo /repo
   ```

   It compares every served file byte for byte with the checkout, and checks the Content-Types, the cache headers, the
   security headers, the CSP, HSTS, that private paths answer 404, `/sw.js` and `/api/health`. Its `switch-over` check asks
   for `/next.html` (it must answer `308` to `/`, with `Cache-Control: no-cache` and no CSP, and `/next.html?v2` must keep its
   query: `Location: /?v2`) and for a file that doesn't exist under `/v1/` (it must answer 404 with the server's own `/v1/` page
   byte for byte, as `text/html`, `no-cache` and the classic CSP): the two answers that keep the way back to the new version
   and the way to classic open. It fails on purpose while `CSP_MODE=report-only` is set.

   Its `precache` check is the service worker's install, judged from outside: it takes the list of files from the served
   `/sw.js`, compiles that script, compares the list with the checkout's files, asks for every file on it the way a browser's
   worker does (`?b=<build>`) and compares each with its sha256. A `sw.js` that was never stamped, or an empty list, fails:
   no browser could install it.

2. **The container, from the inside** (`check-container`): the user isn't root, the data folder is writable and a new file
   there gets mode 0600, the path resolver refuses a symlink, the capabilities are gone and the app folder is read-only.
   Its `precache` check compares the list of `sw.js` with the image's own files (the same names, each with its sha256).
   Its `reminders` check, the last, looks at `reminders.json` in the data folder: with no file yet it passes
   (`no reminders.json yet`); a file must load as the server loads it and be closed to group and others
   (`reminders.json is valid, mode 0600`). After the first unlock, read for `is valid`. It doesn't say whether reminders are
   on: `check-host`'s `health` does.

   ```sh
   docker compose -f deploy/docker-compose.mp.yml run --rm -v "$PWD/tools/check-container.mjs:/t/check-container.mjs:ro" mp node /t/check-container.mjs
   ```

   This builds the image first (`pull_policy: build`), so it checks this checkout's image. Because the check itself is
   the container's command here, it accepts itself as PID 1 and says so; the next command checks the running one.

3. **PID 1 of the running container:**

   ```sh
   docker compose -f deploy/docker-compose.mp.yml exec -T mp cat /proc/1/cmdline | tr '\0' ' '
   ```

   It must print `node server/mp-server.mjs`: node is PID 1 directly (the compose file has no `init`), and no shell is
   in between, so a SIGTERM reaches the server, which shuts
   down in order by itself.

Also check that `up` refuses to start without the data folder: with `MP_DATA_DIR` pointing at a folder that doesn't exist,
`up -d` must fail on the bind mount and create nothing.

## The Cloudflare check on a temporary hostname

Before the cutover, check what Cloudflare does to the site on a hostname nobody uses:

1. Add a temporary, unlisted hostname on the same tunnel (for example `mp-check.polimorph.dev`; service
   `http://127.0.0.1:8385`). It needs the same rules as `todo.polimorph.dev`: the HTTP-to-HTTPS redirect, the two Cache Rules and
   the Configuration Rule settings below (add the hostname to each rule's scope). It is never shared: it is a different
   origin, with empty storage.
2. Run `check-host` in public mode against it, from the checkout (the temporary hostname's name, `https` and no path):

   ```sh
   docker run --rm -v "$PWD":/repo:ro node:24.22.3-trixie-slim node /repo/tools/check-host.mjs --public https://mp-check.polimorph.dev --repo /repo
   ```

   `--public` does everything origin mode does through Cloudflare (the `switch-over` check included, so it proves that the
   edge passes the 308 and the `/v1/` page as the server sends them), plus the `http` to `https` 301 on the same host, HSTS as
   delivered, and `Cache-Control` as delivered on `/`, `/index.html` and one script and one stylesheet taken from the
   served HTML, then on classic's page `/v1/` (it must answer 200) and the three files it names, taken from that page and
   resolved against `/v1/` (a versioned vendor script, a stylesheet and the first script outside `vendor/`). It fails if
   Cloudflare changed any HTML (an injected script or style, Cloudflare Fonts, Rocket Loader), added a `max-age`, or put a
   challenge page in front of the check.

   `cf-cache-status` is judged for three paths, by the `edge-cache` check: `/sw.js`, `/version.json` and `/` are asked twice
   each, at their own URL. It fails on `HIT`, `STALE` or `UPDATING` (the edge answered from its own copy, which would hold
   every browser on an old build) and on a `Cache-Control` that isn't `no-cache`; `MISS`, `EXPIRED` and `REVALIDATED` only
   warn, naming the Cache Rule that should bypass the edge cache for them (the edge stores the path, so the rule doesn't match
   it); `BYPASS`, `DYNAMIC` or no header is right. For every other path the value is only printed. `precache` judges every file
   of the worker's list as delivered; Cloudflare's beacon in the page gives a `warn`, like in `bytes`.
3. Fix what it names (the next section), then delete the temporary hostname.

## The cutover

The new host is verified (both pre-checks and the temporary-hostname check pass) and the Oracle host is still serving
classic 1.0.

1. Export a backup from the live site: one click gives one file.
2. Point the existing `todo.polimorph.dev` route at the homelab: same hostname, same https origin, never a new hostname and
   never a redirect. The Oracle host keeps serving until the new one is verified.
3. **Right away**, purge Cloudflare's cache for the zone (**Purge Everything**), so the edge never serves a 1.0 script it
   cached from the old host.
4. Add the Cache Rule that sets Browser TTL to "Respect origin" for `todo.polimorph.dev` only (below). It is created now
   and not before: the old host's files would otherwise fall back to heuristic caching.
5. If the drain before CP-1 used a Cloudflare rule rather than the Oracle server's own headers, remove that rule now, so
   the new server's own `Cache-Control` applies.
6. Verify the live hostname:

   ```sh
   docker run --rm -v "$PWD":/repo:ro node:24.22.3-trixie-slim node /repo/tools/check-host.mjs --public https://todo.polimorph.dev --repo /repo
   ```

7. Reload or close every open tab of the site on every device: an old tab keeps running the old code. Then check your real
   data, export it once, and look at the console (the owner's CP-1 list). Use the site for a few days before retiring the
   Oracle host.

## Cloudflare settings for this hostname

The zone also serves Folio and the main site, so none of this is zone-wide: use a Configuration Rule and Cache Rules scoped
to `todo.polimorph.dev`. `check-host --public` is what verifies the result; it names the feature that rewrote the HTML or
added the header.

- **HTTP to HTTPS, one of two ways** (`check-host`'s `https-redirect` check verifies the 301 itself):
  - **Always Use HTTPS**, zone-wide: SSL/TLS, Edge Certificates. It is not a per-hostname setting (a Configuration Rule can't
    scope it), so it also redirects the zone's other sites, which is normally harmless; or
  - a **Single Redirect** rule built from the "Redirect from HTTP to HTTPS" template, scoped to this hostname (and the
    temporary one), status 301, query string kept.
- **Cloudflare Web Analytics** stays on (the owner's choice, 2026-12-13: switching it off for one hostname is a paid
  feature). Its automatic setup injects a `beacon.min.js` script into every page; the site's CSP (the new app's at `/`,
  classic's under `/v1/`) blocks it, so it loads nothing and sends nothing, and the console shows one CSP error.
  `check-host --public` takes exactly that tag out before comparing and prints `bytes` (and `precache`) as a `warn` line, not
  a failure. The service worker takes the same tag out of the page it keeps, so a kept page holds none and shows no such error.
- **Off for this hostname:** Rocket Loader, Email Address Obfuscation, Zaraz,
  **Cloudflare Fonts** (it replaces the Google Fonts link with an inline `<style>`), **Page Shield** (client-side security
  monitoring: it adds a `Content-Security-Policy-Report-Only` header with a `report-uri` on another origin, so browsers
  would send reports off the site, and `check-host`'s CSP check fails on it), and any other HTML rewriting.
- **HSTS: Cloudflare's zone-wide HSTS is accepted.** With it on (max-age 15552000, 6 months), the edge replaces the server's
  `max-age=31536000` header. `check-host --public` passes the delivered header when it is the server's own value or has a
  max-age of at least 15552000 (`includeSubDomains` and `preload` allowed) and says which; origin mode stays exact.
- **Visitor addresses:** keep any setting that removes visitor addresses from requests off for this hostname. With
  reminders or feedback on, the unlock limit and the report limit are counted per address and need `CF-Connecting-IP`;
  without it everybody shares one.
- **Cache Rules, scoped to the hostname, two of them:**
  - one that **bypasses the edge cache** for HTML, `sw.js`, `version.json` and `/api/*` (`check-host --public`'s `edge-cache`
    check verifies it for `/sw.js`, `/version.json` and `/`);
  - one that sets Browser TTL to **"Respect origin"**, created at the cutover, when the new server sends its own
    `Cache-Control` on every response.
- The zone-wide Browser Cache TTL stays as it is: it also covers Folio.

## The service worker (v1.7.1)

From v1.7.1 the app registers `/sw.js`, which keeps one whole, checked copy of the app's files in the browser, so the app
opens without a connection. The copy holds only shipped files, never a task.

- **After a deploy** a browser that has the worker downloads the new build in the background and takes it when **Reload** is
  pressed, or when every tab of the site was closed. A refresh never does: it shows the kept build and offers Reload. Only a
  page that didn't start takes the new build by itself, after a refresh.
- **`--kill-sw` switches the worker off for everyone.** `npm run stamp -- <X.Y.Z> --kill-sw` adds `"killSW": true` to
  `version.json`: at its next check every running page removes its worker and the kept copy, and registers none while the line
  is there. The next stamp without the flag takes the line out, and browsers register again. Use it when the worker itself is
  at fault (it keeps serving something broken, or an update can't get through). It needs a page that runs far enough to check:
  for a build that doesn't boot, roll back instead (below). On such a stamp `npm run test:sw-prod` checks the switched-off
  case (the app loads, with no worker and no kept copy) and says so in its ok line.
- **`CSP_MODE=report-only` and workers.** While `CSP_MODE=report-only` is on, no browser installs a worker and a served page
  keeps its enforced policy. The way out of a policy that breaks the app is a build with the corrected policy, deployed with
  the switch off, or `--kill-sw`.
- **A Finalize that fails** after the stamp restores three files, not two: `git restore src/version.js version.json sw.js`.

## Reminders (v1.8)

The app sends reminders through [ntfy](https://ntfy.sh): a browser unlocks with an access key, the server keeps its
schedule and posts each message to the browser's ntfy topic. They are off as long as `MP_KEYS` is unset. Every command here
runs from the repository root, as above.

**Recreate** below means: stop and read the shutdown line, as in "Redeploying", then
`docker compose -f deploy/docker-compose.mp.yml up -d`. That is how a change of `deploy/.env` reaches the container.
**Not `docker compose restart`**: it keeps the old settings.

### Turning them on

**For a first deploy**, finish Setup first (reminders are off, and the network exists), then take these steps. **For a host
that is already set up**, check the new commit out first (as in "Redeploying"), and **add lines to the `deploy/.env` you have;
never copy the example over it.** The container needs outbound HTTPS to the ntfy server (Requirements).

1. **The data folder** is there from Setup; if it is missing, Setup's step 4 (`mkdir`, `chown`) creates it.
   `reminders.json` appears in it at the first unlock.
2. **A key.** Build the image, then make the key with it:

   ```sh
   docker compose -f deploy/docker-compose.mp.yml build mp
   docker run --rm --pull never --network none --log-driver none mp:local node server/mp-server.mjs --new-key owner
   ```

   `--pull never`: only the image built here may make a key; a plain `run` would fetch the name `mp:local` from a registry if
   the image were missing. The tool writes no file, and `--log-driver none` is there so that Docker keeps no log of it. It
   must print four lines on your terminal: a heading, the key, a second heading and the entry for `MP_KEYS`. If nothing
   shows, report it; a key you never saw is worth nothing, since its entry is nowhere. **The key is shown once**: put it into
   a password manager. The entry can't be turned back into it. Keys come only from this tool; a password of your own never
   works. Give each person their own key; a key has room for 10 devices.
3. **The subnet** of the compose network. Docker should hand the tunnel's requests to the container from this network (if it
   doesn't, the log says `forwarding header ignored`, "What the log says"):

   ```sh
   docker network inspect mp_default --format '{{range .IPAM.Config}}{{println .Subnet}}{{end}}'
   ```

   If it prints several lines, they all go into `TRUSTED_PROXY_CIDRS`, with commas between them. Look again after
   `docker compose down`, a network prune, or when the log says `forwarding header ignored`: a new network can have another
   subnet.
4. **The lines in `deploy/.env`** (in a fresh copy of the example they are there as comments: remove the `# ` and replace the
   whole placeholder, angle brackets included):

   1. `NTFY_DAILY_BUDGET=<messages a day>`: your ntfy tier's daily limit minus what else sends from this address ("The
      budgets", below).
   2. `MP_KEYS=<the entry the tool printed>:<messages a day for you>`. The tool prints no number: **add `:<reservation>` to
      the end of your own entry**, for example `owner:<sha256>:100`. The reservation must be more than
      `DEVICE_DAILY_BUDGET` (20), and all reservations together at most `NTFY_DAILY_BUDGET`, else reminders are
      `misconfigured`. If your ntfy tier leaves less than 200 messages a day, reserve about half of `NTFY_DAILY_BUDGET`,
      and more than `DEVICE_DAILY_BUDGET`. Several entries stand on this one line, with commas between them.
   3. `TRUSTED_PROXY_CIDRS=<the subnet of mp_default>`.
   4. `PUBLIC_URL=https://todo.polimorph.dev/`: without it a tap on a notification doesn't open the app.

   Then:

   ```sh
   chmod 600 deploy/.env
   ```

5. **Apply**, as in "Redeploying": stop, read the shutdown line, `up -d --build`. Then run `check-host` (the first
   pre-check): its `health` line must say `ok, reminders on`. **`ok, reminders off` passes too**, and means that `MP_KEYS`
   didn't reach the container: its line is still a comment, or the shell you run Compose in exports another `MP_KEYS`, which
   wins over `deploy/.env`.
6. **The phone.** In the app, Settings ⚙️ › Notifications: enter the key, make a topic (**Generate**) and press **Unlock**.
   In the ntfy app subscribe to that same topic; if `NTFY_SERVER` is set, give the ntfy app that server too. Then press
   **Send test notification**. Anyone who knows the topic can read the reminders.
7. **Run `check-container` again** (the second pre-check). **Now its line must read
   `ok reminders reminders.json is valid, mode 0600`.** `no reminders.json yet` passes too, but after an unlock it means that
   the file isn't where this check looks: look in the log for `reminders state not written`; if `MP_DATA_DIR` was changed
   after the last `up -d`, recreate; right after the unlock, wait a few seconds and run it again. The check doesn't prove
   that reminders are on: `check-host`'s `health` does.

### The settings

All nine go into `deploy/.env`; an empty value counts as unset. A variable of the same name exported in the shell you run
Compose in wins over `deploy/.env`, for every one of them, `NTFY_TOKEN` included.

| Setting | What it is | When unset |
|---|---|---|
| `MP_KEYS` | Who may unlock: `label:sha256` entries, each with an optional `:<reservation>`, commas between them | none: reminders are off |
| `CLIENT_IP_HEADER` | The request header that holds the client's address | `cf-connecting-ip`, from the compose file |
| `TRUSTED_PROXY_CIDRS` | The networks that header is believed from | none: the header is ignored |
| `NTFY_SERVER` | The ntfy server's address | `https://ntfy.sh` |
| `NTFY_TOKEN` | An access token of that server, sent with every message | none |
| `NTFY_DAILY_BUDGET` | Messages a day in all | 200 |
| `KEY_DAILY_BUDGET` | Messages a day for a key without a reservation | 50 |
| `DEVICE_DAILY_BUDGET` | Messages a day for one device | 20 |
| `PUBLIC_URL` | This site's address, opened by a tap on a notification | none: a tap doesn't open the site |

### The budgets

A budget counts messages a day, from 00:00 UTC. A test and a failed message count too; a message that is tried again counts
once, and reminders of one device that are due in the same minute go as one message.

`NTFY_DAILY_BUDGET` is your ntfy tier's daily limit minus what else sends from the same address (Folio's alerts): **look the
limit up on ntfy's own page**; this file names no number for it. For a limit of your own, look on that page at what an account
(its token goes into `NTFY_TOKEN`), a reserved topic or a paid tier gives.

A reservation (`owner:<sha256>:100`) keeps that many for one key, and is also the most that key gets. All reservations must
fit into `NTFY_DAILY_BUDGET`; if they fill it, keys without one get nothing. `DEVICE_DAILY_BUDGET` must be below every key's
budget, so a reservation of 20 or less needs a lower one.

### ntfy

`NTFY_SERVER` is the server's address only, never a topic's (an address with a path is refused). With `http:`, `NTFY_TOKEN`
and the messages go out readable. The token goes to whatever `NTFY_SERVER` is, and to `https://ntfy.sh` when that is unset or
commented out: a token of your own server needs both lines, and `reminders on` doesn't show the mistake.

### What leaked or was lost

- **A key:** put a new key's entry in place of the old one, or remove the entry, then recreate; its devices are signed out.
  **Not `docker compose restart`.** If that was the only entry, reminders are now off: see "Turning them off for everyone".
  If all ten devices of a key are lost, only a new key helps at once, since forgetting a device needs one that is still
  unlocked. (A device is also forgotten 30 days after it last synced, and no sooner than a day after its last reminder.)
- **A topic, `reminders.json` or a backup of it: a new access key alone changes nothing**, because whoever knows a topic can
  read its reminders. Give every device in the file a new topic (Settings ⚙️ › Notifications: **Generate**, **Save topic**)
  and subscribe the ntfy app to the new one. Then delete the backups made before the change: restoring one would send to
  the old topic again.
- **A phone:** **Forget** it from another device with the same key (Settings ⚙️ › Notifications › Devices with this key);
  with no other device, make a new key. If it was subscribed to a topic that other devices use, give those a new topic too.
- **`NTFY_TOKEN`:** revoke it at the ntfy server, put the new one into `deploy/.env`, recreate.

### `reminders.json`

It is sensitive: topics, the titles people chose to include, hashes of keys and of tokens. It has mode 0600 and belongs to
uid 1000. Use one server per data folder, on a local disk.

- **Backup**, at any time (the server replaces the file whole), **into a folder outside the checkout**. Keep only a few:
  old ones keep the titles of devices forgotten since.

  ```sh
  sudo install -d -m 700 <a private folder outside the checkout>
  sudo cp -p /mnt/sata512/mp/data/reminders.json <that folder>/reminders-<date>.json
  ```

- **Restore.** An old file brings back devices forgotten since, and can repeat reminders of the last 6 hours. It also
  brings back each device's old topic: if a topic was changed since because it leaked, give that device a new topic again
  right after the restore (**Generate**, **Save topic**) and subscribe the ntfy app to it. Read the shutdown line after the
  second command, as in "Redeploying".

  ```sh
  docker compose -f deploy/docker-compose.mp.yml stop mp
  docker compose -f deploy/docker-compose.mp.yml logs --tail=5 mp
  sudo install -m 600 -o 1000 -g 1000 <the backup> /mnt/sata512/mp/data/reminders.json
  docker compose -f deploy/docker-compose.mp.yml up -d
  ```

- **`reminders.json is not valid`:** reminders are off and the file is left alone. Stop the container, then restore a backup,
  or move the file to that private folder and start empty: then everyone unlocks again.
- **`reminders.json can't be read (EACCES)`:** give the file back to the server, then recreate:
  `sudo chown 1000:1000 /mnt/sata512/mp/data/reminders.json` and `sudo chmod 600 /mnt/sata512/mp/data/reminders.json`.
- **The host's clock:** more than 30 days ahead, even briefly, expires devices; set back by more than a day, it can repeat
  reminders.

### Turning them off for everyone

Remove `MP_KEYS` from `deploy/.env`, recreate, then delete `reminders.json`, `reminders.json.tmp` and the backups: without
`MP_KEYS` the server doesn't touch the first two. (Removing one entry while others stay cleans up after itself.)

```sh
sudo rm -f /mnt/sata512/mp/data/reminders.json /mnt/sata512/mp/data/reminders.json.tmp
```

### What the log says

```sh
docker compose -f deploy/docker-compose.mp.yml logs mp
```

Each line starts with `mp-server: `. None holds a key, topic, title or address.

| Line | Cause | Way out |
|---|---|---|
| `reminders misconfigured: <reason>` | A setting or the file is wrong. `/api/health` says `misconfigured`, every reminder route is a 404, the site itself runs | The reason names the first thing wrong (an `MP_KEYS` entry by its number): fix it and recreate. For the file, see "`reminders.json`" above |
| `reminders module failed to load (<code or name>)` | The server couldn't load its reminder code, or it didn't start within 5 s (`ETIMEDOUT`: look at the data folder's disk) | Check the disk, deploy the commit again; if it stays, report the line |
| `reminders handler failed (<code or name>)` | One request about reminders got a 500; everything else goes on | Report the line |
| `forwarding header ignored <N> times: check TRUSTED_PROXY_CIDRS` | A request's address header came from outside those networks (or none are set), so everybody shares one limit, for unlocking and for reports. Requests about reminders and feedback reports can cause it | Read the subnet again (step 3 above), recreate |
| `reminders state not written (<code or name>)` | The file couldn't be written; no reminder is sent while that lasts | Check the free space and that the data folder belongs to 1000:1000 (`check-container`'s `data`) |
| `ntfy failed <N> times (last: <status or reason>)` | ntfy didn't take messages (at most one line an hour) | `401` or `403`: the token or the server; `429`: ntfy's limit, lower `NTFY_DAILY_BUDGET`; `5xx`: the ntfy server is failing, the message is tried again; a `3xx`: give the address it redirects to; `network`: no answer, check the outbound connection and `NTFY_SERVER` |
| `reminders beat failed (<code or name>)` | A step of the sending timer failed; the next one is tried | If it repeats, report the line |
| `module close failed (<code or name>)` | At shutdown the last write failed: the last changes may be lost | Check the data folder, as for `state not written` |

**No `forwarding header ignored` line means that no header was ignored, not that the header arrives.** If something in front
of the server removes it, or it holds no address, there is no line and everybody shares one limit, for unlocking and for
reports.

## Feedback (v1.9.1)

The app's **Send feedback** has a **Send** button. A report reaches this server, which checks it and hands it to Folio's
feedback service, another app on the same host, over a private Docker network called `mp-feedback`, with a key that both
`.env` files hold. Folio keeps it and shows it in its review panel, named Master Procrastinator; its `deploy/README.md`,
"Master Procrastinator's reports", says how long it is kept and what the alert says. This server keeps nothing. Feedback is
off while `FEEDBACK_PROXY_KEY` is unset: Send then says that the site doesn't take reports, and Copy and Download work.
Every command here runs from the repository root. **Recreate** means what it means under "Reminders (v1.8)": stop, read the
shutdown line, then `docker compose -f deploy/docker-compose.mp.yml up -d`. **Not `docker compose restart`**: it keeps the
old settings.

### Turning it on

The order matters: this site's `up` makes the network, and Folio's `up` fails while the network doesn't exist.

1. **Deploy this site first** (as in "Redeploying"). It makes `mp-feedback`, which `docker network ls` then lists. Never
   make it by hand.
2. **A key**, one text for both `.env` files, never committed:

   ```sh
   openssl rand -hex 32
   ```

3. **Folio**, following its README, "Master Procrastinator's reports": uncomment its two `mp-feedback` places, put the key
   into its `.env` as `FEEDBACK_PROXY_KEY=<the key>`, without quotes, and update it. `PANEL_KEY` must be set there: this
   site's container can reach the panel's port over the network.
4. **The lines in `deploy/.env`** (add them to the file you have; never copy the example over it):

   1. `TRUSTED_PROXY_CIDRS=<the subnet of mp_default>`, the one "Reminders (v1.8)" prints in its step 3. **Needed even
      with reminders off**, else all visitors share one report limit. It **never** holds the `mp-feedback` network: whatever
      is on it would then be believed about a visitor's address.
   2. `FEEDBACK_PROXY_KEY=<the same key>`, without quotes.

   Then `chmod 600 deploy/.env` and recreate. Leave `FEEDBACK_URL` unset on one host.
5. **Check.** Run `check-host` (the first pre-check): its `health` line must end in `feedback on`, as in
   `ok, reminders on, feedback on`. A line without it means that the key didn't reach the container ("Troubleshooting").
6. **One test report.** In the app, open **Send feedback**, write a short idea and press **Send**. It shows in Folio's panel
   under Master Procrastinator.

### The settings

Both go into `deploy/.env`; an empty value counts as unset. A variable of the same name exported in the shell you run Compose
in wins over `deploy/.env`.

| Setting | What it is | When unset |
|---|---|---|
| `FEEDBACK_PROXY_KEY` | The key both servers hold: 32 to 256 letters, digits, `-` or `_` | none: feedback is off |
| `FEEDBACK_URL` | Folio's route for these reports. It must end in `/api/feedback/mp` | `http://folio:8080/api/feedback/mp` |

**Leave `FEEDBACK_URL` unset on one host.** An address is only for a Folio somewhere else, and **never an `http:` address
outside the shared network**: the key, the reports and the visitors' addresses would be readable on the way. Folio's own
`/api/feedback` is refused (the setting is `misconfigured`): it would take a report as Folio's and could send its first
line in the alert.

From one network at most 5 reports in 10 minutes and 20 a day are taken, and 100 an hour from everyone. Folio counts them
again, apart from its own reports.

### What the log says

```sh
docker compose -f deploy/docker-compose.mp.yml logs mp
```

Each line starts with `mp-server: `. None holds the key, the address set, a visitor's address or a word of a report.

| Line | Cause | Way out |
|---|---|---|
| `feedback misconfigured: <reason>` | A setting is wrong. `/api/health` says `"feedback":"misconfigured"`, Send says that the site doesn't take reports, the site itself runs | The reason names the first wrong setting: fix it and recreate |
| `feedback not delivered <N> times (last: <status, code, timeout or no id>)` | Folio didn't confirm a report. The first is logged at once, then at most one line an hour, with the count. The sender was told that it couldn't be delivered or that it isn't certain it arrived; when Folio itself refused it, that the server didn't accept it (`400`, `413`) or that there were too many reports (`429`) | Find the last value in "Troubleshooting" |
| `feedback handler failed (<code or name>)` | One report got a 500; everything else goes on | Report the line |
| `forwarding header ignored <N> times: check TRUSTED_PROXY_CIDRS` | A request's address header came from outside those networks (or none are set), so everybody shares one report limit | Set `TRUSTED_PROXY_CIDRS` (step 4 above), recreate |

### Changing the key, turning it off

- **A new key** goes into both `.env` files, then both containers are recreated. In between, Send says that the report
  couldn't be delivered.
- **Off:** remove `FEEDBACK_PROXY_KEY` from `deploy/.env` and recreate. `check-host` no longer names feedback, and Send says
  that the site doesn't take reports. The reports Folio keeps stay there.
- `docker inspect mp` and `docker compose config` show the key: whoever can run Docker on the host can read it.

### The network

**Once Folio has joined, it needs `mp-feedback` to start.** Here use `stop` and `up -d`, not `down`: with Folio running,
`down` can't remove `mp-feedback` and says so (harmless); with Folio stopped it does, as a network prune does, and Folio's
next `up` fails because the network isn't found. The way out: `up -d` here first, which makes it again, then `up -d` for
Folio (add `--force-recreate` if it still says so); or comment Folio's two places out again, the only way after a rollback
of this site to before v1.9.1. Never make the network by hand, and let no other service join it.

## Rollback

A release that fails to boot is rolled back, not fixed forward. There are two rollbacks. From v1.7.2 a page that doesn't start
also takes the next build by itself, but rollback stays the documented and tested way.

**To the previous checkpoint's commit, on the homelab** (the usual one): `git checkout <that commit>` and redeploy as in
the next section. It serves the same origin, and every release reads and writes the data of the next one without loss.
Tabs of v1.7.0 or later offer Reload at their next check (at a focus, else within 20 minutes), because these targets serve a
`version.json`; older tabs move on their next load. To a checkpoint that has its own `sw.js`: a browser with a worker moves
when Reload is pressed or all its tabs were closed, never by a refresh. Only a page that didn't start takes the new build by
itself, after a refresh.

**To a target without `sw.js`** (v1.3 and `eb736a3` among them) the server's built-in `/sw.js` retires installed workers, and
that moves a browser by itself, with nobody pressing anything: at the running app's next check, or after a refresh or two.
Read this section before the checkout, or on `main`: the older commit has its own, older README.

A running tab with a worker goes back by itself at its next check, once its saves, imports, restores and exports are done and
its open dialogs are closed. A tab that no worker controls yet (its first visit since the worker came) offers Reload at that
check, as above. **A page that didn't start asks nobody by itself: refresh it once, or press its Reload link.** It then reloads
by itself, at once or after about 10 s; keep it in front meanwhile. A tab that shows 'An older tab replaced your tasks' offers
the new version and waits for Reload; an offline one waits too, and says why. A suspended tab moves when it wakes. `/v1/` tabs
are left alone. For these targets nothing has to be closed first; the Oracle host below is different.

**Reminders.** To a commit before v1.8 reminders stop. `reminders.json` stays on the disk with its topics and titles, and
nobody can delete their data from the app meanwhile. Deploying forward again resumes the old schedules, up to 6 hours late:
until a device has opened the new version, it can get reminders for tasks finished, moved or deleted during the rollback. If
the rollback is to last, or you don't want that, move the file to a private folder or delete it before deploying forward;
then everyone unlocks again.

**Feedback.** To a commit before v1.9.1 Send is gone, and its compose file makes no `mp-feedback`. If Folio has joined it,
comment Folio's two places out again (and `up -d` Folio) before a `down` or a network prune here removes the network.

**Back to the Oracle host (classic 1.0)**, by switching the `todo.polimorph.dev` route back. Close every other tab of
the site first. That host has no `version.json`, so no open tab learns of the rollback or stops its background work:
closing every other tab first stays required. Classic 1.0 keeps every field, key and record that 1.1 wrote, but it
brings back B8 (a deleted task's file is deleted at once, ignoring `mp.pendingDeletes` and `mp.protectedFiles`), B19 (a
stale tab overwrites another tab's changes), B20 (a failed save is silent), B22, B23 and B24 (dragging with the title
filter on deletes the hidden tasks, a slow IndexedDB lets the empty list be saved over the stored one, and a legacy
inline file that fails to move is dropped), and three shapes it mishandles: its first load writes `[]` over a
`hw.tasks` that 1.1 found unreadable (**if 1.1 shows the unreadable notice, use Export raw data before switching**), a
`null` attachment stops it from starting, and an item whose `iconId` still carries an old `iconDataURL` gets that old
icon back. The Oracle host sends no CSP, so B6 (a description's HTML runs) and B21 (an imported HTML or SVG file runs
script on the site) come back too.

**Purge Everything in Cloudflare is required on a rollback, before any tab is reloaded**, not merely recommended: classic
1.0's page loads `js/` and `css/` by the same unversioned URLs that `check-host --public` fetched from the homelab through
the edge, so the edge may hold 1.1's copies, and a 1.0 page running a 1.1 script on real data is the result.

**Oracle: a browser with a worker opens the kept new app once more**, drops the worker at that page's first check without a
message, and gets classic 1.0 at the next load. So after the purge, open the site, wait a few seconds and reload, once in each
browser, before you judge or use it.

**A browser with "Always open classic" on** goes to `/v1/` instead, which that host answers with a 404, and it keeps its
worker: open `/?v2` there once, wait a few seconds, then open `/`. `--kill-sw` does not reach such a browser either: it is
sent to `/v1/` before anything checks.

Coming back from the fallback, to the homelab:
the first 1.1 load after the fallback shows the seal-broken notice and deletes no file for 24 h; that is expected.

## Back to classic (rollback of the switch-over)

The switch-over (v1.3.9) put the new app at `/` and classic 1.1 at `/v1/`. If the new app at `/` has to go, the way back is the
usual one: **deploy `eb736a3` as it is** (CP-2a's commit, classic 1.1 at the root, the preview at `/next.html`), as in
"Redeploying" below, and run the first pre-check from that checkout (its own tools check it, so there is no `switch-over` check
in that run). Then Purge Everything in Cloudflare as a precaution, so that nothing of the new site's answers stays at the edge.

- **What comes back.** Classic 1.1 is at `/` again and the preview is at `/next.html` again. `/v1/` is still classic's copy,
  byte for byte the root. Tabs of v1.7.0 or later offer Reload at their next check (at a focus, else within 20 minutes),
  because these targets serve a `version.json`; older tabs move on their next load. `eb736a3` has no `sw.js`, so a browser
  with a service worker moves by itself, as above ("To a target without `sw.js`"): a running tab goes back once its saves are
  done and its dialogs are closed, a tab on its first visit since the worker came offers Reload, and a page that didn't start
  needs one refresh. Nothing has to be closed first.
- **Data.** The new app's data is read and edited by classic 1.1 without loss (tested: classic 1.1 boots over data the new app
  wrote, renders it and edits it). Backups the new app took (the `pre2` backup and the prerelease ones) stay in IndexedDB, in the
  `files` store, and classic never lists them.
- **A file that only a backup holds** stays: `mp.protectedFiles` names it, and classic 1.1's deferred deletion keeps a file
  that name protects (tested, 25 hours after a task that used it was deleted).
- **`mp.classic`** (the choice "Stay on 1.1") is left as it is. Classic 1.1 at the root never redirects, so while the rollback
  stands the key does nothing, and it takes effect again when the switch-over is redeployed.
- **`/next.html`** is a page again, no longer a 308. The 308 was sent with `Cache-Control: no-cache`, so a browser asks again
  instead of remembering it. The preview copy has two cases. If the switch-over had not yet deleted the copy, it is still there,
  and its `preview.deleteAfter` date stays, so after a redeploy of the switch-over that copy is deleted on schedule. If the
  switch-over had deleted it, a copy is made again, from the real data, on the first open of `/next.html`, with no date, and the
  redeploy dates it from its first find, 30 days later. Pressing "Reset from real data" in the restored preview replaces the copy
  and gives it no date either, so the 30 days start again at the redeploy. The copy is only a copy: no real data is lost in any case.

## Redeploying

`up -d` removes the old container with its log, so the shutdown line could no longer be read. Stop first and read it:

```sh
docker compose -f deploy/docker-compose.mp.yml stop mp
docker compose -f deploy/docker-compose.mp.yml logs --tail=5 mp
```

The log must show `mp-server: stopped`. `mp-server: stopped (deadline)` means the shutdown flush did not finish within its
8 s; no line at all means it did not run. With reminders on, `mp-server: stopped` also says that the last changes are in
`reminders.json`; with `module close failed` before it, with `(deadline)` or with no line, they may be lost. Then update and
start:

```sh
git fetch --tags && git checkout <the commit the parent names>
docker compose -f deploy/docker-compose.mp.yml up -d --build
```

and run the first pre-check again. The 10 s `stop_grace_period` leaves the server 2 s more than its own deadline.

## Troubleshooting

| What you see | Why | What to do |
|---|---|---|
| An empty reply or a reset from `http://127.0.0.1:8385` | The server listens on 127.0.0.1 inside the container: `HOST` isn't `0.0.0.0` | `HOST` is a literal in the compose file; never `${HOST}`, which an empty value turns into the loopback address |
| A 404 for a path that exists in the repository | The path isn't in the allowlist (`SITE` in `server/lib/allowlist.mjs`) | A served path is added to the three files in one commit: the allowlist, `deploy/Dockerfile` and `.dockerignore` |
| `check-host`'s `csp` fails, saying `CSP_MODE` is set to report-only | The emergency switch was left on in `deploy/.env` | Comment it out and `up -d` again |
| `up` fails on the bind mount ("bind source path does not exist") | The data folder doesn't exist | Create it as in Setup, with its owner |
| The container restarts, or `ps` says `unhealthy` | The server refused to start or stopped answering | `docker compose -f deploy/docker-compose.mp.yml logs mp` shows its start-up error (an invalid `CSP_MODE`, a port in use) |
| `check-host`'s `bytes` fails with "line endings only" | The checkout holds CRLF files (a copied Windows tree) | Clone again on the Linux host |
| `check-host --public` fails `bytes` with "injected markup" | Cloudflare rewrote the HTML; the detail shows the added tag's opening (Web Analytics' own `beacon.min.js` tag is accepted and only warns, so this is something else) | Turn off the feature in the settings above (Rocket Loader, Cloudflare Fonts, Page Shield, ...) |
| `cache-control` or `cache-as-delivered` names an added `max-age` | A Cache Rule or Browser TTL is adding one | Set Browser TTL to "Respect origin" for this hostname, and remove the drain's rule |
| "challenged by the edge" | A bot or WAF challenge is answering the check | Let the check's requests (User-Agent `mp-check-host/1`) through for the temporary hostname |
| `reachable` fails with `CERT_HAS_EXPIRED`, `ENOTFOUND` or `ECONNREFUSED` | `check-host --public` could not get `/` at all: the certificate, the DNS name or the tunnel is at fault, not a challenge | Fix the named cause; no other check runs until `/` answers |
| `exec /usr/local/bin/node: operation not permitted` (or the same for Docker's init) in the logs, the container restarting | `no-new-privileges` (a `security_opt`) or `init` was added back: this host's Docker can't start a container's first process under `no-new-privileges` | Remove them; the compose file explains why neither is needed (`deploy-compose.test.js` guards this) |
| A 502 from Cloudflare | The tunnel's service isn't `http://127.0.0.1:8385`, or the port isn't published (cloudflared runs on the host network and can't resolve `mp`) | Set the public hostname's service to `http://127.0.0.1:8385`; `docker port mp` must show `8080/tcp -> 127.0.0.1:8385` |
| `check-host`'s `switch-over` fails on `/next.html` | The server isn't the switch-over build (an older checkout answers the preview page), or a Cloudflare rule rewrites the redirect (status, `Location`, or a cached copy) | Deploy the commit the parent named; remove the redirect or caching rule for this hostname; purge the cache |
| `check-host`'s `switch-over` fails on `/v1/mp-check-host-missing` | The answer isn't the server's `/v1/` page: the edge replaced the 404 (a custom error page) or the body, or `CSP_MODE=report-only` is set | Turn off error-page rewriting for this hostname; comment out `CSP_MODE` and `up -d` again |
| `check-container` fails `user`, `caps` or `read-only` | The compose file lost `user`, `cap_drop` or `read_only` | Restore them (`deploy-compose.test.js` guards this) |
| `check-container` fails `data` with `EACCES` | The data folder isn't owned by 1000:1000 | `sudo chown 1000:1000 /mnt/sata512/mp/data` |
| `check-host`'s `precache` fails: "the placeholder (not stamped)", "the list lacks" or "not the bytes of the list's sha256" | The checkout isn't a stamped commit (a branch before Finalize, a hand-edited or CRLF file), or something between the server and the check changes a file | Deploy the commit the parent named; clone on the Linux host; turn off the edge feature that rewrites files; purge the cache |
| `check-host --public`'s `edge-cache` fails with `HIT`, `STALE` or `UPDATING`, or warns with `MISS`, `EXPIRED` or `REVALIDATED` | The Cache Rule that bypasses the edge cache for HTML, `sw.js` and `version.json` is missing or doesn't match the hostname | Fix the rule (Cloudflare settings, above), purge the cache and run the check again |
| `check-container`'s `precache` fails | The image's files aren't the ones `sw.js` lists: an unstamped checkout, or a file the image lost | Deploy the commit the parent named and build again |
| `reminders: misconfigured` in `check-host`'s `health` (from v1.8) | Reminders couldn't start: a setting or the file is wrong, or the module didn't load | Read the container's log for `reminders misconfigured: <reason>` or `reminders module failed to load (...)` ("What the log says" under "Reminders (v1.8)") |
| `check-host`'s `health` says `ok, reminders off` after you turned them on | `MP_KEYS` didn't reach the container | Uncomment or add the line in `deploy/.env`, unset an exported `MP_KEYS`, recreate |
| `check-container` fails `reminders` | `reminders.json` is damaged, can't be read by uid 1000, or others can read it | Do what the line says (`chown` and `chmod` take the file's name, never the folder's alone), then recreate and read `check-host`'s `health` (the server reads the file only when it starts); for "not valid" see "`reminders.json`" under "Reminders (v1.8)" |
| `check-container`'s `reminders` says `no reminders.json yet` after an unlock | The file isn't where the check looks, or wasn't written yet | Look for `reminders state not written` in the log; recreate if `MP_DATA_DIR` changed; wait a few seconds and run it again |
| `feedback: misconfigured` in `check-host`'s `health` (from v1.9.1) | A feedback setting is wrong | Read the container's log for `feedback misconfigured: <reason>` ("What the log says" under "Feedback (v1.9.1)") |
| `check-host`'s `health` doesn't name feedback after you turned it on | `FEEDBACK_PROXY_KEY` didn't reach the container | Uncomment or add the line in `deploy/.env`, unset an exported `FEEDBACK_PROXY_KEY`, recreate |
| Folio's `up` says that the network `mp-feedback` (or a network id) was not found (from v1.9.1) | This site's `down` or a network prune removed it | `up -d` here first, then `up -d` Folio (add `--force-recreate` if it still says so), or comment Folio's two places out |
| `feedback not delivered` with `(last: 403)` | The two keys differ | Put the same key into both `.env` files and recreate both containers |
| `feedback not delivered` with `(last: 404)` | Folio is older than its route for these reports, or has no valid key | Update Folio; check its `FEEDBACK_PROXY_KEY` and its log |
| `feedback not delivered` with `(last: ENOTFOUND)`, `(last: EAI_AGAIN)`, `(last: ECONNREFUSED)` or `(last: EHOSTUNREACH)` | Folio isn't on the `mp-feedback` network, or isn't running | Uncomment Folio's two `mp-feedback` places and `up -d` Folio; `docker compose ps` there shows whether it runs |
| `feedback not delivered` with `(last: timeout)` | Folio didn't answer within 8 s; the report may have arrived | Look at Folio's log, and at its disk; the sender was told that it isn't certain |
| `feedback not delivered` with `(last: no id)` | The answer had no report id: something other than Folio's route answered, or Folio dropped the report | Check `FEEDBACK_URL` (unset it on one host) and that Folio is up to date |
| `feedback not delivered` with another last value | Folio refused the report (`400`, `413`; `429` for one network's limit; `503` for its hourly limit or a full store), couldn't write it (`500`: check Folio's disk and data folder; its log says `a report couldn't be kept`), or the connection broke (`ECONNRESET`, `closed`) | Look at Folio's log; update both to their newest versions |
