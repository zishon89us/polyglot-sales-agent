# The dashboard's image (M4 unit U6): the built Next.js app and the server
# of the project's own that stands in front of it. Built from the root of
# the repository:
#
#   docker build --file apps/dashboard/Dockerfile .
#
# What goes into the build is what `apps/dashboard/Dockerfile.dockerignore`
# leaves in. The base image is named by tag, not pinned to a digest (#279).

# First stage: everything, to build the app. The framework's build wants
# the type tooling, which is a development dependency of the workspace.
FROM node:22-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @polyglot-sales-agent/dashboard run build

# Second stage: what runs, put together. The dashboard, the one workspace
# package it imports, and their dependencies from the lockfile; no test, no
# type tooling, no other app.
FROM node:22-slim AS install
ENV NODE_ENV=production
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core packages/core
COPY apps/dashboard apps/dashboard
RUN pnpm install --frozen-lockfile --prod --filter '@polyglot-sales-agent/dashboard...'
# The built app, without the build's own cache.
COPY --from=build /app/apps/dashboard/.next apps/dashboard/.next
RUN rm -rf apps/dashboard/.next/cache

# Third stage: the image. Node and the files above, and no package manager
# in the file system a container sees: npm, corepack and the pnpm it
# fetched are of no use to a running dashboard, and the image scan found
# known vulnerabilities, rated high and critical, in what they bundle
# (2026-12-21). The base image's own layers still hold them; nothing in a
# container can run them.
FROM node:22-slim
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
WORKDIR /app
COPY --from=install /app /app
# Not root, and nothing under /app is this user's to change.
USER node
CMD ["node", "apps/dashboard/server.ts"]
