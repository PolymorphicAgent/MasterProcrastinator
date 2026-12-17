# Master Procrastinator's image (roadmap §7 v1.1.6, brief item 1), built by deploy/docker-compose.mp.yml with the
# repository root as its context. It holds Node.js, the server (server/, plain .mjs files with no dependencies) and
# the site files that server/lib/allowlist.mjs lists in SITE, and nothing else: no npm, no tests, no docs, no tools,
# no package.json. A version that adds a served path changes three files in one commit: server/lib/allowlist.mjs,
# this file and .dockerignore (tests/unit/deploy-agreement.test.js fails otherwise and says which).

# One stage, because nothing is built: the site is static files. The base is pinned by its exact version tag, whose
# major is .nvmrc's (a unit test checks that, so a Node bump changes both). The tag's multi-architecture index digest
# can't be fetched without Docker access; the README's setup has the owner add it at the first build, as
# `node:24.22.3-trixie-slim@sha256:...` from `docker buildx imagetools inspect node:24.22.3-trixie-slim`.
FROM node:24.22.3-trixie-slim

# npm, npx, corepack and yarn are removed from the image: nothing here installs or builds software, so a process that
# somehow ran inside the container would find no package manager (roadmap §7 v1.1.6). This is a shell-form RUN on
# purpose, since it needs `&&` and a glob; it runs once, at build time, as root, before USER. It is one of the two RUN
# lines of this file, and the deploy test pins exactly those two (brief item 1).
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

# The server and the site, one COPY per SITE entry (two files may share one), each to the same path under /app and
# owned by root: no --chown and no --chmod, so the user the server runs as can read the files and can't change them.
# Never `COPY . .`: the context is already cut down by .dockerignore, and this list is the second lock.
COPY server /app/server
COPY index.html ABOUT.md next.html version.json /app/
COPY js /app/js
COPY css /app/css
COPY img /app/img
COPY vendor /app/vendor
COPY version-readmes /app/version-readmes
COPY v1 /app/v1
COPY src /app/src
COPY styles /app/styles

# The second RUN makes /app readable by everyone and writable by no one but root (a checkout made under a strict umask
# would give uid 1000 unreadable files, and a loose one group or other write bits), then clears every setuid and setgid
# bit in the image and fails the build if one is left, so nothing in the image can raise a process's privileges: the job
# no-new-privileges would do (the homelab's Docker can't start a container under it: see the compose file).
RUN chmod -R u=rwX,go=rX /app \
    && find / -xdev -type f -perm /6000 -exec chmod ug-s {} + \
    && ! find / -xdev -type f -perm /6000 | grep .

# The server listens on every interface inside the container (HOST); which address outside can reach it is the compose
# file's network (no published port, only the tunnel network). PORT is the port the tunnel reaches. USER is numeric,
# after the last RUN, so a numeric uid is all the container runtime has to know and nothing after it runs as root.
WORKDIR /app
ENV HOST=0.0.0.0 PORT=8080
USER 1000:1000
EXPOSE 8080

# The base image's entrypoint script is cleared, so no shell stands between Docker and the server: PID 1 is node itself
# (`node server/mp-server.mjs`; the compose file has no init), and a SIGTERM reaches node, which
# then runs the shutdown flush (v1.1.5; roadmap §7 v1.1.6). CMD is an exec-form array and has no --dev: production mode.
# There is no HEALTHCHECK here; the compose file has it.
ENTRYPOINT []
CMD ["node", "server/mp-server.mjs"]
