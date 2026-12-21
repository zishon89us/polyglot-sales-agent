# One image for every process of the product (api, worker, ops, the
# database tool) and for the development stand-in for WhatsApp. Which one
# runs is the command given to the container; `docker-compose.yml` shows
# each. Node runs the TypeScript sources as they are (ADR 0002): there is
# no build step.
#
# The base image is named by tag, not pinned to a digest (#279).

# First stage: the sources and what they need, put together with pnpm.
FROM node:22-slim AS install
ENV NODE_ENV=production
WORKDIR /app
# pnpm at the version `package.json` names.
RUN corepack enable
COPY . .
# From the lockfile, and only what runs: no test or lint tooling.
# The dashboard is not in this image (`.dockerignore` leaves its files out,
# and this leaves its dependencies out): it has an image of its own, and
# its framework is of no use to the API or the worker.
RUN pnpm install --frozen-lockfile --prod --filter '!@polyglot-sales-agent/dashboard'

# Second stage: the image. Node and the files above, and no package manager
# in the file system a container sees: npm, corepack and the pnpm it
# fetched are of no use to a running process, and the image scan found
# known vulnerabilities in what they bundle (#405). The base image's own
# layers still hold them; nothing in a container can run them.
FROM node:22-slim
ENV NODE_ENV=production
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
WORKDIR /app
COPY --from=install /app /app
# Not root, and nothing under /app is this user's to change.
USER node
CMD ["node", "apps/api/src/main.ts"]
