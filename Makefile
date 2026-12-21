# `make check` is the one local check, and the `check` job of
# .github/workflows/ci.yml runs exactly this. CI adds three things that need the
# network or GitHub: the dependency audit (`make audit`), the secret scan and a
# lint of the pull-request title.
#
# `build` makes the one thing that is built, the dashboard's app; Node runs
# every other source as it is (ADR 0002).
# The self-test plants wrong files in the workspace while it runs, so targets
# must not run in parallel with it.
.NOTPARALLEL:
.PHONY: setup identity check build browser format lint typecheck test selftest commitlint docs audit \
	db-up db-setup db-down dev dev-down e2e eval eval-fast

setup:
	pnpm install --frozen-lockfile

# The eval harness (docs/ai/eval-plan.md; M3 unit U16). Until a provider's
# model is wired in (U17) both run the cases on the answers their author
# wrote: that shows the harness works and each case can be passed, and is
# not a score. `eval` runs each case three times, `eval-fast` the subset
# once. They need the tests' PostgreSQL server (`db-up`) and write to
# evals/reports/, which is not committed.
eval:
	pnpm run eval

eval-fast:
	pnpm run eval --fast

# For the maintainer and the AI agent only: author commits in this clone under
# the maintainer's identity (AGENTS.md section 2).
identity:
	sh tools/git-identity.sh set

# The tests need a PostgreSQL 16 server. `db-up` starts one in Docker;
# any server works if PSA_TEST_ADMIN_URL in `.env` points at it. `db-setup`
# prepares the development database: the three roles, the migrations, then
# the isolation check. It reads `.env` (copy `.env.example`). The database
# itself must exist and be UTF-8: the migrations refuse another encoding.
# On a server whose default is another, make it with
#   CREATE DATABASE psa ENCODING 'UTF8' TEMPLATE template0;
# and remake a database that was made otherwise.
db-up:
	docker compose up --detach --wait db

db-setup:
	pnpm run db bootstrap
	pnpm run db up
	pnpm run db check

db-down:
	docker compose down

# The whole product on this machine, in Docker: the database, a demo tenant,
# the API, the worker, the dashboard at http://127.0.0.1:3001, and the
# stand-in for WhatsApp with its page at http://127.0.0.1:4010. `e2e` sends
# a message through it and waits for the echo, then asks the dashboard for
# its page. Development only: see `docker-compose.yml`.
dev:
	docker compose up --build

dev-down:
	docker compose down --volumes

e2e:
	node tools/e2e.ts

# lint covers formatting, lint rules (warnings fail) and import order.
# build makes the dashboard's app: its type check reads what the build
# writes, and its tests serve the built app. test needs the database
# server (see db-up).
check: lint build typecheck test docs selftest commitlint

# The dashboard is the one thing that is built (Next.js). The framework's
# usage report is turned off, so that the local check calls nothing.
build:
	NEXT_TELEMETRY_DISABLED=1 pnpm run build

# The dashboard in a real browser: the content security policy as a
# browser applies it, the accessibility rules, a narrow screen, and the
# pages for signing in against the real API and worker (which need the
# database server, and a network address that is not a loopback one). Not
# in `check`, which must run on a machine with no browser. PSA_BROWSER names
# a Chromium or Chrome to use; without it, the one Playwright installed
# (`pnpm --filter @polyglot-sales-agent/dashboard exec playwright-core install chromium`).
browser: build
	pnpm run browser

format:
	pnpm run format

lint:
	pnpm run lint

typecheck:
	pnpm run typecheck

test:
	pnpm run test

selftest:
	pnpm run selftest

# Document checks: stories against the traceability table, the sections of
# each decision record, relative links, and a lint of the OpenAPI file.
docs:
	pnpm run check:docs
	pnpm run lint:openapi

# Needs the network. Fails on a known vulnerability rated high or critical.
audit:
	pnpm run audit

# Lints every commit on this branch that is not on origin/main, and checks
# that each commit the agent co-authored is authored under the maintainer's
# identity.
commitlint:
	pnpm run commitlint
	sh tools/git-identity.sh check
