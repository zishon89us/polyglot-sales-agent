# Gate 4 review: the dashboard in the stack (M4 unit U6, part two)

Date: 2026-12-21. Reviewed: the part's three commits (`786619f`). The
reviewer was an independent agent that did not write the change,
working in a copy of the repository with no network and no Docker. The
report is below as handed back, not edited; the author's response
follows it.

---

## The report: "Gate 4 review: M4 unit U6 part two, the dashboard in the stack"

- **Date:** 2026-12-21
- **Commit reviewed:** `786619f9fd5c9b2dc63b30a41e554d063855a3f1` (`git diff main..HEAD`, three commits, 11 files, 289 insertions and 18 deletions)
- **Worked in:** `/tmp/review-u6b`. `git status --short` is empty at the end; nothing committed or pushed; the temporary files I made under `/tmp` are removed.

**Verdict: no High finding.** No secret from the repository goes into the image as defined, the API trusts one address that a browser cannot connect from, and both new ports are published to `127.0.0.1` only. There are ten Low findings and six Notes. The Lows I would fix first are H1 (a nested `.env` is not ignored), H2 (the build's keys are under-described) and H3 (a claim about the 197 unread matches that nothing supports).

## What I ran, and what I saw

| Command | Result |
| --- | --- |
| `pg_isready -h 127.0.0.1` | accepting connections |
| `docker compose config -q` (Compose v5.8.1, no daemon) | exit 0 |
| `docker compose config` | `dashboard` has `default: ipv4_address: 172.30.213.10`; every other service has `default: null`, so each joins the same network with an automatic address |
| Stage 2 simulated in a temporary directory: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `packages/core`, `apps/dashboard`, minus what the ignore file drops; then `NODE_ENV=production pnpm install --frozen-lockfile --prod --offline --filter '@polyglot-sales-agent/dashboard...'` (pnpm 10.28.0) | "Scope: 2 of 3 workspace projects", 19 packages added, exit 0. No `sharp`, no `typescript`. `apps/dashboard/node_modules` holds `next`, `react`, `react-dom` and `@polyglot-sales-agent/core -> ../../../../packages/core`, all relative symlinks |
| `.next` copied in without `cache`, tree owned by root; `node apps/dashboard/server.ts` run as uid 65534 with `PSA_ENV=production NODE_ENV=production PSA_API_URL=http://127.0.0.1:1 PSA_DASHBOARD_PORT=4581` (Node v22.23.5) | Logged `listening`. `/` answered 200 with the nonce policy and the page; `/healthz` 200 `{"status":"ok"}`; `/api/v1/x` 503 `unavailable` (log: `api-unreachable ECONNREFUSED`); `/_next/image` 404. No file was created in the tree. `next.config.ts` loaded with no `typescript` package and no `tsconfig.base.json` |
| `pnpm exec vitest run tools/e2e.test.ts` | 1 file, **16 tests passed**, 76 s |
| Six mutants, one vitest process at a time, each restored with `git checkout` | table below |
| `node -e` calling `dashboardCheck("http://127.0.0.1:1")` | rejects with the bare message `fetch failed` |

## What I did not and could not check

- **Docker, above all.** No image was built, no layer inspected, no container or network started. Everything about stages 1 and 3, file ownership in the image, the network's address assignment, the gateway address and the scan is reasoning, or the CI facts I was given.
- The scan action's commit against the network. `11983a512817154c80a9db660c1a184be7513ed6` is 40 hex characters and the comment says `v7.4.3`; whether that commit is that tag I cannot say.
- Issues #279, #405 and #231, and the "160 open review-finding issues (counted 2026-12-21)" in `architecture.md`. I did not verify the numbers or what the issues say.
- Mermaid rendering: no renderer here. I read both diagrams and found no syntax fault (every label is quoted; the two new edges are well formed).
- The simulation is not the image. It installed both the gnu and musl native packages (448 MB), and my Node is whatever this machine has, not `node:22-slim`.

## Findings

### H1 (Low). A `.env` file below the root is not ignored, and one in `apps/dashboard` would be in the final image and read by the framework
- **Evidence:** `apps/dashboard/Dockerfile.dockerignore:8-10` has `.env`, `.env.*`, `!.env.example`. A dockerignore pattern is matched from the context root, unlike a `.gitignore` one, so these match only root files (from knowledge, fairly sure; untested). `Dockerfile:29` copies all of `apps/dashboard` into stage 2 and line 46 copies that into the image. Next.js loads `.env`, `.env.local` and `.env.production` from the app's directory at start.
- **Limit:** the repository has no such file (`find` shows only `./.env.example`), so CI's image is not affected. It needs a developer's own file and a local build. The root `.dockerignore` has the same patterns, from before this change.
- **Fix:** `**/.env`, `**/.env.*`, `!**/.env.example` in both ignore files.

### H2 (Low). The documents name one file and one feature for the build's generated keys; there are more
- **Evidence:** `docs/design/notes/m4-u6-dashboard-skeleton.md:411-414` says the keys are for "a feature the app does not use (`.next/prerender-manifest.json`)". In the built app the draft-mode id, signing key and encryption key are in `.next/prerender-manifest.json`, in `.next/server/preview-props.json` and in a compiled chunk under `.next/server/chunks/ssr/`. A different key, `encryptionKey` (44 characters, the framework's key for server actions), is in `.next/server/server-reference-manifest.json` and `.js`.
- **Why it is Low:** the app has no server action (`"node": {}`) and no draft-mode route, the page is dynamic, and the image has a local tag and is pushed nowhere. Each build makes new keys. The note says honestly that the scan says nothing of them.
- **Fix:** name both kinds and the files, and say that anyone who holds an image holds that build's keys. Open an issue for when a page uses either feature or the image is published.

### H3 (Low). "in the base image's system packages" is said of 197 matches that the same sentence says nobody has read
- **Evidence:** note lines 448-449; `STATUS.md:1258` is careful ("set aside unread"). The log line I was given says only "ignoring 197 matches due to user-provided ignore rules". Where they sit is a likely guess, not a finding.
- **Also:** `only-fixed` sets aside more than "no fix" in the plain sense; it includes "won't fix" and unknown fix state (from knowledge of Grype).
- **Fix:** drop the clause or mark it as a guess, or run once without `only-fixed` and record what the 197 are.

### H4 (Low). "The image now holds no package manager" is true of the files a container sees, not of the image's layers
- **Evidence (reasoning):** `Dockerfile:42-43` removes npm, corepack and yarn in a layer above the base image's. The base layers still carry them inside the image, and Grype's default view is the squashed one, which is why it passes.
- A scanner set to read every layer would still report them. Nothing can run them in a container, so the security claim holds; the wording is stronger than the fact.
- **Fix:** say "no package manager in the container's file system" in the Dockerfile comment, the note and STATUS.

### H5 (Low). The fixed address can be taken by another container, which the API would then trust
- **Evidence:** `docker-compose.yml:79` and `:112`; the network has a subnet and no `ip_range`.
- **Reasoning, untested:** automatic addresses come from the same /24, the lowest free first as far as I know (not sure for every Docker version). A first `up` gives `.2` to about `.6`, so `.10` is safe and CI passed. With eight automatic containers alive while the dashboard is down (`--scale worker=5`, or several `docker compose run`), one gets `.10`: the dashboard then fails to start and that container is the API's trusted proxy.
- **Limit:** local development only, and the container would be one of the stack's own.
- **Fix:** add `ip_range: 172.30.213.128/25` beside the subnet and keep the fixed address outside it; change the two other places to match.

### H6 (Low). `dashboardCheck` does not wait, and a dashboard that is not there fails as "fetch failed"
- **Evidence:** `tools/e2e.ts:142-169` has no retry. `docker compose up --detach` returns when the container has started, not when it listens. In CI the check comes after two round trips that take seconds, so it passed; that order is the only thing holding it.
- A closed port gives the bare `fetch failed` (I ran it), with no "e2e: the dashboard:" prefix. A body that is not JSON would throw a parser's message.
- The second test's title says "when there is no dashboard", but it points at the mock, which is something else answering, not nothing (`tools/e2e.test.ts:170`).
- **Fix:** wait for `/healthz` with a deadline as `echoRoundTrip` does for the mock; wrap fetch and JSON failures in `fail(...)`; test a closed port.

### H7 (Low). Two of the check's three claims have no test that could fail, and the check says nothing of `PSA_TRUSTED_PROXIES`
- **Evidence:** mutants M1, M5 and M6 below survive.
- The trusted-proxy part is said: the note has "What the API counts as the source of a browser on the host is not tested in the stack", and T63 says "by reasoning and not by a test". So in the stack nothing shows the API trusts `172.30.213.10` at all; a wrong value would count everybody as one source and CI would stay green.
- The policy check and the session check are simply unguarded. The policy itself has tests elsewhere, from part one.
- **Fix:** two small negative tests with a stub server (a page without the policy; a session answer that is not 401), or drop the claim from the comment.

### H8 (Low). The scan makes pull requests fail for reasons outside them, and no document says so
- **Evidence:** `ci.yml:106-112` has `fail-build: true` on an image built from `node:22-slim`, a floating tag, with a vulnerability database fetched on each run. A newly published high or critical with a fix, in the base or in `next`, turns the job red on a pull request that changed nothing related. A failed download of Grype or its database does the same.
- I searched the note and STATUS for "floating", "unrelated" and "goes red": nothing. The Dockerfile comment says only that the base is not pinned (#279).
- The scan step runs only if the e2e step passed, so a broken stack hides a scan result. "Show what the stack printed" (`if: failure()`) and "Stop the stack" (`if: always()`) still run after a scan failure; that is right.
- **Fix:** one sentence in the note and in the CI comment: what to do when it fails on an unrelated pull request, and that the scan needs the network.

### H9 (Low). `http://localhost:3001` shows the page, and every change from it will be refused as a forgery; only `127.0.0.1` is named and the reason is not given
- **Evidence:** `packages/core/src/access.ts:99-119` returns the URL's origin and the API compares it with the browser's `Origin`. Development accepts `http` (the https rule is a production fact, `apps/api/src/config.ts:95`). The second new test shows it: the same dashboard by the name `localhost` gets `403 csrf-failed`.
- No effect today, since there is no sign-in page. In U7 it becomes the first thing a developer trips over. README line 139 and the compose comment give the address and do not say that the other name will not work.
- **Fix:** one clause in the README and the compose comment now, or a line in U7's plan.

### H10 (Low). "eleven packages" beside a list of nine names
- **Evidence:** note lines 441-446 name `tar`, `cross-spawn`, `pacote`, `sigstore`, `minimatch`, `brace-expansion`, `ip-address`, `picomatch` and pnpm. I cannot see the log; eleven may count two versions of one name.
- **Fix:** say which count it is.

### Notes
- **N1.** The image carries `apps/dashboard/Dockerfile`, `Dockerfile.dockerignore`, `tsconfig.json`, and the root `package.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml`. Harmless; the lockfile helps the scanner.
- **N2.** The `Makefile` comment for `dev` (lines 53-56) lists what the stack starts without the dashboard. In the second diagram the node still reads "dashboard, Next.js, a client of api" while the new table row says the pages call the API from the browser and the dashboard forwards. Both are stale by a phrase.
- **N3.** `make e2e` now fails for a stack with no dashboard, with no way to skip. Acceptable, since the compose file always has one and the script's header says it asks the dashboard. The message is H6's.
- **N4.** A machine that already has the project's network from before this change must have it remade for the new subnet. Depending on the Compose version that is automatic or an error asking for `docker compose down` (from knowledge, untested). The compose comment covers a taken range, not this.
- **N5.** Stages 1 and 2 fetch pnpm through corepack by version, with no hash in `packageManager` (`package.json:7`). The same holds in the root Dockerfile, so it is older than this change; it belongs with #279 and #405.
- **N6.** `dashboard`'s health check has no time limit of its own in the `fetch`; Docker's 5 s timeout covers it.

## The mutant table

Each was run with `pnpm exec vitest run tools/e2e.test.ts -t "M4 unit U6"` (2 tests in scope).

| # | Mutant | Result |
| --- | --- | --- |
| M1 | Test settings: `PSA_TRUSTED_PROXIES` removed | **Survives** (2 passed) |
| M2 | Test settings: `PSA_DASHBOARD_URL` set to `http://127.0.0.1:9` | Killed: test 1, "answered 403 csrf-failed" |
| M3 | `dashboardCheck` sends no `origin` | Killed: test 1, "answered 403 csrf-failed" |
| M4 | `dashboardCheck` accepts any sign-in answer | Killed: test 2, "promise resolved { page: 200, session: 401, signIn: 403 } instead of rejecting" |
| M5 | `dashboardCheck` does not look at the content security policy | **Survives** (2 passed) |
| M6 | `dashboardCheck` accepts any answer to "who is signed in" | **Survives** (2 passed) |

## What holds

- **The ignore file is the one used.** BuildKit takes `<Dockerfile name>.dockerignore` beside the Dockerfile in place of the root file (from knowledge, sure). CI's build is the proof: the root `.dockerignore` drops `apps/dashboard`, so `COPY apps/dashboard` would have failed under it. The old builder would fail the same way, not leak.
- **Stage 1 loses nothing it needs.** `evals` is a lockfile importer and is ignored, yet CI's frozen install passed. No source under `packages/core/src` or `apps/dashboard` outside tests imports from a `fixtures` directory (grep). `next.config.ts` sets `ignoreBuildErrors`, so the missing test files do not matter to the build.
- **Stage 2 is enough to run.** `server.ts` and `server/*.ts` import only Node, `next` and `@polyglot-sales-agent/core`; `packages/core/package.json` has no dependency; `ignoredOptionalDependencies: sharp` is honoured. The simulation served all three paths.
- **Stage 3's removals do not break Node.** `/usr/local/lib/node_modules` holds only npm and corepack; `node -e "fetch(...)"` needs neither. The final stage never runs `corepack enable`, so it has no pnpm shim and no `/root/.cache`. What is left of the base is Node's headers and documents (reasoning).
- **`COPY --from=install /app /app` keeps the module tree working:** every link pnpm made is relative and inside `/app` (seen in the simulation); files hard-linked from a store outside come across as files (reasoning).
- **"Nothing under /app is that user's to change" holds:** `COPY` without `--chown` gives root ownership, with modes from the checkout (reasoning). The app ran as another user over a root-owned tree, without `.next/cache`, and wrote nothing. A failed write would not show in the log, since the framework's output is dropped in production; I looked for new files and found none.
- `NODE_ENV=production` and `NEXT_TELEMETRY_DISABLED=1` are set in the final stage; `CMD` is the exec form, so Node gets `SIGTERM` itself.
- **Compose:** valid; both new ports bound to `127.0.0.1`; `depends_on: api: service_healthy` has a health check on `api` to wait for; `PSA_TRUSTED_PROXIES` is one address, and Fastify's `trustProxy` takes the list as given (`apps/api/src/server.ts:59-62`).
- **The gateway comment is right, by reasoning.** A connection through the published port reaches the dashboard from an address that is not `.10` (the gateway on Linux), the dashboard appends it, and the API counts it. Trusting the whole network would make that address trusted and the next entry a browser's to write. Untested, as the documents say.
- Nothing else in the repository parses `docker-compose.yml` or asserts its services (grep: three comments only).
- **CI:** the action is pinned by a 40-hex commit like every other in the file; the five inputs match what the job logs show working; the step's comment matches its settings.
- **Test data:** `nobody@example.com`, and a password that carries `local-only`. No real-looking address or secret in the diff.
- **Documents:** "three stages", "the job fails on a vulnerability rated high or critical that has a fix", "looks for vulnerabilities only, not secrets", "the other image is not scanned" and "197 matches with no fix were set aside unread" all match the files and the given CI facts. T63's new sentence claims no more than was done. The note's "tried without Docker ... run read-only as another user" I reproduced.

---

## Author's response

No High finding, so no second review was asked for. **Every fix below
was checked by the author only,** and what touches Docker by CI's
build and not by the author, who has no Docker.

| Finding | Response |
| --- | --- |
| H1 Low | Fixed in both ignore files: a `.env` at any depth is left out |
| H2 Low | Fixed in the note: both kinds of key, their files, and that whoever holds an image holds that build's keys. Issue #406 for the day an image is published or a page uses either feature |
| H3 Low | Fixed: the clause is gone; the note says where the 197 sit is not known, and that they are matches with no fix to take, published or planned |
| H4 Low | Fixed in the Dockerfile's comment, the note and the status: no package manager in the file system a container sees; the base image's layers still hold npm |
| H5 Low | Fixed as suggested: automatic addresses come from the upper half of the range, and the dashboard's is in the lower. **Untried by the author;** CI's stack job is what shows the file is taken |
| H6 Low | Fixed: the check waits for the health route up to a time, says so when nothing answers, and reads an answer that is not JSON as one with no code. Tests for a closed port and for something else at the address |
| H7 Low | Fixed for the policy and for the session, each with a stand-in that has the fault. **Not fixed for `PSA_TRUSTED_PROXIES`:** nothing in the stack shows what the API counts, as the note and T63 already say; M1 still survives |
| H8 Low | Fixed: the step's comment and the note say it needs the network and can fail on a pull request that changed nothing related, and that the finding is then its own work |
| H9 Low | Fixed: the README and the compose file say to use `127.0.0.1` and not `localhost`, and why |
| H10 Low | Fixed: eleven versions of nine packages |
| N2 | Fixed: the `Makefile`'s comment and the diagram's label |
| N4 | The compose file's comment now says an older network has another range and how to remove it |
| N1, N3, N5, N6 | Not changed. N5 is with #405 |
