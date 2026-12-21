---
status: "accepted by the agent; awaiting maintainer review"
date: 2026-11-16
decision-makers: "the maintainer, on the agent's proposal"
---

# TypeScript on Node.js with Fastify, in one repository

## Context and Problem Statement

The product has three running parts: an API that receives webhooks and serves
the dashboard, workers that process messages and timers, and the dashboard
itself. Which language, runtime and web framework should they use, and should
they share one repository?

## Decision Drivers

- One maintainer directing one agent: fewer languages and tools mean less to
  keep correct.
- The state machines (`docs/design/state-machines.md`) must be written once
  and used by API, workers and tests.
- Request and webhook payloads must be validated against schemas, and the API
  contract published as OpenAPI (`AGENTS.md`, section 11).
- NFR-M5: strict typing with no unexplained `any`.
- NFR-M4: a working local stack in five commands or fewer.

## Considered Options

- TypeScript on Node.js, Fastify for the API, one repository with workspaces
- Python with FastAPI for API and workers, TypeScript only for the dashboard
- Go for API and workers, TypeScript only for the dashboard

## Decision Outcome

Chosen option: "TypeScript on Node.js, Fastify, one repository with
workspaces", because it lets the domain rules, the schemas and their types be
written once and shared by every part, including the dashboard.

Specifics:

- TypeScript in strict mode on the current Node.js long-term-support line.
- Fastify for the API, with route schemas as the single source for request
  validation and the generated OpenAPI file.
- One repository with package-manager workspaces: `apps/` for the runnable
  parts, `packages/` for libraries, as laid out in `AGENTS.md` section 4.
- The domain rules (state machines, timing rule, message classes) live in
  `packages/core` as pure functions with no I/O, so they can be tested
  exhaustively.
- Next.js for the dashboard (see ADR 0008 for how it authenticates).

### Consequences

- Good, because one type definition serves the API, the workers and the
  dashboard, so a changed field is a compile error everywhere at once.
- Good, because pure domain functions can be tested in the same way the
  Python design models were, and replace those models.
- Bad, because Node.js runs on one thread per process: a slow synchronous
  step blocks other requests. The webhook path must do no heavy work, which
  the queue design (ADR 0004) already requires.
- Bad, because the wider ecosystem for AI evaluation tooling is stronger in
  Python. The eval runner will be written in TypeScript; if that proves
  costly, it can be a separate Python tool that reads the same dataset files.
- Bad, because the two design models written in Python become throwaway once
  the TypeScript tests exist.

### Confirmation

By the end of M2: CI runs type checking in strict mode with zero errors; a
lint rule fails on `any` without a reason comment; the OpenAPI file is
generated from route schemas and linted; `packages/core` has no import of a
database, network or framework module, checked by an import-boundary test.

## Pros and Cons of the Options

### TypeScript on Node.js with Fastify

- Good, because types and schemas are shared across all three parts.
- Good, because one toolchain: one linter, one test runner, one build.
- Bad, because of the single-thread constraint noted above.

### Python with FastAPI, TypeScript dashboard

- Good, because AI and evaluation libraries are most mature in Python.
- Bad, because the API contract and domain types must be kept in step across
  two languages, by generation or by hand.
- Bad, because two toolchains for one maintainer.

### Go, TypeScript dashboard

- Good, because of performance and simple deployment as one binary.
- Bad, because the same two-language cost, and performance is not the
  constraint: the reference load is 20 messages a second and the model call
  dominates reply time.

## More Information

- No library version has been verified. "Current long-term-support line"
  must be checked against the Node.js release schedule when M2 starts.
- This confirms the default in `AGENTS.md` section 3.
- Reopen if the eval tooling in TypeScript blocks milestone M3.

## Amendment, 2026-11-17: tooling and the Node.js line (M2 unit U1)

This record asked for a check of the Node.js release schedule when M2
starts, and left the tools to the unit that needs them. The first code
review (Gate 4) found neither recorded.

**Node.js.** Read on 2026-11-17 as search extracts, not in full:
<https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule>
(Node.js 26 enters long-term support in October 2026 and is the last line
under the old schedule) and <https://nodejs.org/en/about/previous-releases>
(22 is in maintenance; the extract seen still showed 24 as the active line).
The two extracts do not agree on which line is the active one today, so the
statement is an assumption until read in full.

Decision: the code must run on **Node.js 22.18 or later** (22.12 at first; raised in unit U2 because the tools are TypeScript files run directly by Node.js, which needs 22.18 as far as the reviewer and the agent know; not verified against the release notes). 22 is what the
agent's environment provides and is still supported; CI (unit U2) runs the
checks on 22 and on the newest long-term-support line. Type definitions are
pinned to the 22 line, the oldest supported, so that nothing newer is used
by accident. `engines` is advisory; nothing enforces it until CI does.

**Tools.** Each was chosen on 2026-11-17. Versions are pinned exactly.
Licences are from the npm registry. `pnpm audit` reported no known
vulnerabilities on that date.

| Tool | Version | Licence | Last published | Why this one | Considered instead |
| --- | --- | --- | --- | --- | --- |
| pnpm | 10.28.0 | MIT | Active; 12.x is the newest line | Workspaces, a strict lockfile, already present in the agent's environment. The 10 line is used because that is what is installed; moving to 12 is a separate change | npm workspaces |
| TypeScript | 7.0.2 | Apache-2.0 | 2026-11-16 | Required by this record | — |
| Biome | 2.6.8 | MIT or Apache-2.0 | 2026-11-15 | One tool and one configuration for formatting, lint and import order; fast enough to run on every check | ESLint with Prettier: more rules and plug-ins, two tools to keep in step |
| Vitest | 5.1.0 | MIT | 2026-11-02 | Runs TypeScript and ES modules without a build step | Node's built-in test runner: no dependency, fewer features |
| commitlint | 21.2.4 | MIT | 2026-10-18 | Enforces the commit format of `AGENTS.md` section 4 | A hand-written check |
| @types/node | 22.20.5 | MIT | — | Types for the Node.js line above | — |
| yaml | 2.9.1 | ISC | Not recorded; added in unit U3, when `pnpm audit` again reported no known vulnerabilities | Reads the OpenAPI file in the shared-names check | A hand-written extraction of the enums, which would be fragile |
| fastify | 5.12.8 | MIT | 2026-11-02; added in unit U6 | The framework this record chose. It brings 46 packages of its own, all MIT, ISC or BSD-3-Clause; their maintenance was not looked at one by one |
| @redocly/cli | 2.79.0 | MIT | Not recorded; added in unit U2 | Lints the OpenAPI file; the rule set was already in `redocly.yaml` | Spectral |

CI actions, added in unit U2 and pinned to the commit each release tag
pointed to on 2026-11-17: `actions/checkout` v7.0.1, `actions/setup-node`
v7.1.0, `pnpm/action-setup` v6.1.1, `gitleaks/gitleaks-action` v3.0.0. Their
documentation was not read; the inputs used are the long-standing ones, and
the first CI run is the check that they still work.

Two limits found by the code review of unit U2:

- `@redocly/cli` ships its own bundled dependencies. They do not appear in
  the lockfile, so the licence summary above and `pnpm audit` do not cover
  them.
- `allowImportingTsExtensions` is set in the base TypeScript configuration
  so that tools can be run directly by Node.js. It is only legal while
  nothing is emitted; the first package that is built must override it.

All are development dependencies; none ships in the product. Their 110
transitive packages are under MIT, ISC, Apache-2.0, BSD-3-Clause,
Python-2.0 (one) and MPL-2.0 (three: `lightningcss` and its platform
binaries, through Vitest). MPL-2.0 applies file by file and places no
condition on this project's own code.

Not verified: how actively each tool is maintained beyond its last
publication date, and whether a newer major version of any of them has
changed its licence.

## Amendment, 2026-12-08 (M4 unit U1; decisions row 62)

The maintainer confirmed on 2026-12-08 that the dashboard is a Next.js
app, a client of the API. Before any of it is built, what "a client"
means is fixed here:

- **`apps/dashboard` holds no business rule, opens no database
  connection and imports nothing from `packages/db`.** Every read and
  write is a call to `apps/api`. A boundary test checks the imports, as
  one does for the core and the packs (ADR 0012).
- **The browser sees one origin.** The dashboard serves the pages and
  forwards every request under `/api` to `apps/api`, cookie and headers
  included. It adds no credential of its own and is configured with no
  secret (ADR 0008). **It adds one thing: the address of whatever connected to it, appended
  to the forwarding header.** It never replaces that header and never
  reads an entry of it, so a browser that sends a forwarding header of
  its own names nobody. `apps/api` is told to trust the dashboard, and
  any proxy in front of it, by address; without that the limits by
  source of ADR 0008 count every person as one. If the framework cannot be made to do that reliably, the proxy
  in front routes `/api` straight to `apps/api` and the dashboard
  forwards nothing; U6 decides by a test.
- **Roles and tenants are decided by the API only.** A page that hides
  a control from an agent is a convenience; the route refuses the agent
  whether or not the control is shown.
- **The version of Next.js, and each package it brings,** are checked
  for licence, upkeep and known faults in the pull request of M4 unit
  U6, which adds them, as `AGENTS.md` asks. Nothing is installed by
  this record.

### Consequences of the amendment

- Good, because the screens cannot reach the database, whatever a page
  does.
- **Bad, because every password and every session cookie passes
  through the dashboard's process on its way to the API.** It stores
  none, but whoever controls that process can read them as they pass.
  The threat model has no entry for this hop; U6 adds one.
- Bad, because a second framework and its packages are a larger
  surface to keep patched than the API alone.

### Confirmation of the amendment

By the end of M4: the boundary test on the dashboard's imports; a test
that a sign-in through the dashboard is counted against the browser's
address, and that a forwarding header the browser forged is not
counted; a test that an agent is refused a route whose control a page
hides.

The alternative weighed in the plan of M4, pages rendered by `apps/api`
with no second framework, was not chosen: it would have fewer
dependencies, and would put the screens and the routes that guard them
in one process, where a mistake in a page could reach the database.

## Amendment of 2026-12-18: the OpenAPI file is not generated

Decided by the agent in M4 unit U5 (`design/notes/m4-u5-roles-and-routes.md`);
row 71 of `decisions-needed.md` asks the maintainer.

This record said that routes are validated by schemas and that the
OpenAPI file is generated from them. Neither was built. Each route
checks its own body in code, so that it can give the exact answers the
API's design asks for (an unknown field is 400, a value out of range is
422 naming its field, one answer whatever the reason where a reason
would tell an attacker something); there are no schemas to generate
from, and adding them to every route to produce a file would be a
second description of the same thing.

- **The file is written by hand, beside the code.** The script that
  wrote it in the design phase is deleted: in U4 the file was changed
  without it, and two sources had drifted.
- **A test holds the routes to the file:** every route the API serves
  is in it with the same method, path and role, and the file lists the
  answers the guard can give each; every operation in the file, built
  or not, has a role, its security schemes and those answers.
- **What is lost:** nothing holds the shape of a request's or an
  answer's body to the file. A body's fields can be changed in code and
  not in the file, and only a reader would notice.

## Amendment of 2026-12-20: how the dashboard forwards, and what it brings (M4 unit U6)

Decided by the agent in M4 unit U6 (`design/notes/m4-u6-dashboard-skeleton.md`);
row 72 of `decisions-needed.md` asks the maintainer.

The amendment of 2026-12-08 left one thing to a test: whether the
framework can be made to append the address of whatever connected to
it to the forwarding header. **It cannot.** Run on 2026-12-20 against
Next.js 16.5.3 (`next start`): with no `X-Forwarded-For` the app saw
`127.0.0.1`; with one sent by the client it saw the client's value
alone. A browser could have named any source.

- **The dashboard's process is a Node.js HTTP server of the project's
  own** (`apps/dashboard/server.ts`), in front of Next.js through its
  documented custom server. A request whose target starts with `/api/`
  is forwarded by that server and never reaches the framework. The
  other choice the amendment named, a proxy in front that routes
  `/api` itself, would have put the rule in a component this project
  does not ship.
- **It serves a built app only.** `make check` gains a `build` step,
  the first thing in this repository that is built.
- **What it costs:** about 330 lines (`server/forward.ts`) that every password passes
  through, which must be right about HTTP framing. The design review
  found that the first design let a request's body reach the API as a
  second request; the rule that came of it (one request in is at most
  one request out) is tested against a bare TCP server that keeps
  every byte.
- **Next.js is used for pages and nothing else in this unit:** no
  route handler, no server action, no proxy file, no image service. A
  test reads the app's files for each.

**Dependencies added,** each read from the npm registry on 2026-12-20,
versions pinned exactly. `pnpm audit` reported no known vulnerability
on that date.

| Package | Version | Licence | Published | Why | Considered instead |
| --- | --- | --- | --- | --- | --- |
| next | 16.5.3 | MIT | 2026-12-17 | The framework this record chose | Pages rendered by `apps/api` (weighed in the plan of M4) |
| react, react-dom | 19.3.1 | MIT | 2026-10-14 | Next.js needs them | — |
| @types/react, @types/react-dom | 19.3.4, 19.3.0 | MIT | 2026-12-14, 2026-09-09 | Types; development only | — |
| playwright-core | 1.66.1 | Apache-2.0 | 2026-12-17 | Drives a browser for the browser cases; development only. The library without its own test runner, since Vitest runs the cases | `@playwright/test`: a second test runner |
| @axe-core/playwright (with axe-core) | 4.14.1 | **MPL-2.0** | 2026-11-24 | The accessibility rules NFR-U2 names; development only, not shipped | — |

- With Next.js come 16 more packages in what is shipped: MIT, ISC,
  Apache-2.0, BSD-3-Clause, and one of data under CC-BY-4.0
  (`caniuse-lite`). Their upkeep was not looked at one by one.
- **`sharp` is left out** (`ignoredOptionalDependencies`): Next.js
  lists it as optional, for an image service the dashboard does not
  use, and its native library is LGPL-3.0-or-later.
- **MPL-2.0 is a licence this project had not used.** It asks that
  changes to the MPL-covered files themselves be published; the
  project changes none and ships none of them. Named here for the
  maintainer.
- Not verified: the frameworks' own security advisories beyond what
  `pnpm audit` knows; the browser the driver downloads in CI.

## Amendment of 2026-12-21: pnpm 10.34.10

The table above names pnpm 10.28.0. The image scan of M4 unit U6 rated
that version high: 23 advisories against it, 11 of them high, the last
fixed in 10.34.5 (Grype 0.122.1, 2026-12-21; the advisories themselves
were not read, only their ratings and the versions that fix them).
`package.json` now names **10.34.10**, the newest of the 10 line (MIT,
published 2026-12-10). The lockfile did not change. Not moved to the
12 line, the newest: that is a change of major version with its own
reading to do (#405).
The version is named with the SHA-512 of its package as the npm
registry gave it on 2026-12-21, which corepack checks when it fetches
pnpm. Read from the registry the same day: the licence, the date, and
that 10.34.10 is what the registry tags as the latest of the 10 line.

