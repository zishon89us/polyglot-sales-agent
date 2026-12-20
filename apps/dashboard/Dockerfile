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

# Second stage: what runs. The dashboard, the one workspace package it
# imports, and their dependencies from the lockfile; no test, no type
# tooling, no other app.
FROM node:22-slim
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core packages/core
COPY apps/dashboard apps/dashboard
RUN pnpm install --frozen-lockfile --prod --filter '@polyglot-sales-agent/dashboard...'
# The built app, without the build's own cache.
COPY --from=build /app/apps/dashboard/.next apps/dashboard/.next
RUN rm -rf apps/dashboard/.next/cache
# Not root, and nothing under /app is this user's to change.
USER node
CMD ["node", "apps/dashboard/server.ts"]
