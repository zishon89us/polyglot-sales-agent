# Gate 4 review: #405, pnpm and the product's image

Date: 2026-12-21. Reviewed: the change's one commit (`bbb8cb4`). The
reviewer was an independent agent that did not write it, reading a
copy of the repository with no network and no Docker. The report is
below as handed back, not edited; the author's response follows it.

---

## The report: "Gate 4 review: #405, pnpm and the product's image"

- **Date:** 2026-12-21
- **Commit:** `bbb8cb4c759fcf5bd6cf266bf6c6b8271f5740ec` (one commit on `main..HEAD`, 6 files, +51 −6)
- **Read:** `git show HEAD`; `Dockerfile`; `apps/dashboard/Dockerfile`; `.dockerignore`; `docker-compose.yml`; `tools/dev-setup.sh`; `.github/workflows/ci.yml`; `pnpm-workspace.yaml`; the head of `pnpm-lock.yaml`; `docs/STATUS.md:1244-1270`; `docs/design/notes/m4-u6-dashboard-skeleton.md:440-466`; the ADR 0002 amendment.
- **Ran:** `docker compose config -q` (exit 0), and greps for `10.28`, `pnpm@`, `action-setup`, `corepack`, `#279`, `#405`, "not scanned", "other image", `docker compose run|exec`, `child_process|spawn|execFile|fork`.
- **Could not check:**
  - Any build of the image, or any CI log; the CI facts are taken as given.
  - The npm registry: "newest of the 10 line", "published 2026-12-10", "MIT", and that 12 is the newest line.
  - "Grype 0.122.1", which is not among the facts I was given.
  - What issues #405 and #279 say.
  - pnpm's changelog from 10.28 to 10.34.

## Findings

**P1 (Low): two "not scanned" statements are now false, and the change left them.**
- `docs/STATUS.md:1257-1258`: "Not scanned: the other image (#279)". The new entry starts directly below, at line 1262.
- `docs/design/notes/m4-u6-dashboard-skeleton.md:450`: "The existing image is still not scanned (#279)". The change updated the sentence at lines 463-465 of the same bullet list, and the CI comment, but not this one.
- Both are records of U6, so they were true when written. The note now disagrees with itself: one bullet is in the present tense, the other is corrected to the past.
- Fix: at each place add "(scanned since #405)", or put the note's line 450 in the past tense as lines 463-465 were.

**P2 (Low): "no package manager" claims more than the image holds.**
- `docs/STATUS.md:1266-1267` says the product's image "holds no package manager that a container can see or run".
- The final stage is `node:22-slim`, which is Debian. `apt`, `apt-get` and `dpkg` are still there; the `rm -rf` at `Dockerfile:29-30` removes only npm, npx, corepack and yarn. This is reasoning from the base image; I did not inspect the image.
- The Dockerfile's own comment is correct, because it names "npm, corepack and the pnpm it fetched". The dashboard's wording has the same fault and is older than this change.
- Fix: write "no npm, corepack, yarn or pnpm" in STATUS, or add "(the base's apt and dpkg remain)".

**P3 (Low): pnpm is still fetched by version with no hash, and the change does not list that as not done.**
- `package.json:7` is `pnpm@10.34.10` with no `+sha512…` suffix. `corepack enable` at `Dockerfile:14` then fetches whatever the registry serves under that version.
- The previous review assigned this to #405: N5 at `docs/reviews/2026-12-21-gate4-m4-u6-dashboard-in-the-stack.md:100`, and line 154 says "N5 is with #405".
- The STATUS entry's "Not done" list (lines 1269-1270) names the 12 line, a secret scan and the unread matches, but not this.
- Fix: add the hash, or add the item to "Not done" and to the issue.

**P4 (Note): a failing dashboard scan hides the product's scan.**
- The new step at `ci.yml:117-126` follows the dashboard's scan and has no `if:` condition. If the first scan fails, the second is skipped and the run says nothing about the product's image.
- Fix, if wanted: `if: success() || failure()` on the second step. The current order is acceptable.

**P5 (Note): ADR 0002's table still names 10.28.0, with a reason that no longer applies.**
- `docs/adr/0002-language-runtime-and-framework.md:128` still reads "10.28.0 … The 10 line is used because that is what is installed".
- The amendment says "The table above names pnpm 10.28.0", so a reader is told. That suits an append-only ADR, but a reader of the table alone gets the old version.
- No fix needed if amendments are the convention here.

**P6 (Note): three claims in the amendment rest on nothing I can see.**
- "Grype 0.122.1" and "MIT, published 2026-12-10" are not in the facts given or in the repo.
- "Newest of the 10 line" is also unverified; the given facts show only that a fix exists at 10.34.5 and that 10.34.10 installs.
- "23 advisories, 11 of them high, the last fixed in 10.34.5" matches the given facts.
- "The lockfile did not change" is confirmed: `pnpm-lock.yaml` is not in the diff.
- The author should confirm the three from the scan log and the registry.

**P7 (Note): the documents do not say when other machines pick up the new pnpm.**
- CI: `pnpm/action-setup` has no `version:` input anywhere (`ci.yml:65`, `:151`, `:173`; `eval.yml:82`, `:137`), so it takes `packageManager`. From memory of the action's behaviour, the `check` job therefore runs 10.34.10. The given log line "using pnpm v10.34.10" covers only the image builds, which use corepack.
- A developer gets the new version through corepack (`CONTRIBUTING.md:48`, still true: "pnpm 10"). From memory, a standalone pnpm 10 also switches itself to the `packageManager` version.
- A machine with neither and no network keeps its old pnpm. That affects no image.

## What holds

- **Nothing in a container needs a package manager at run time.**
  - Every `command:` for the image is `node …` or `sh tools/dev-setup.sh` (`docker-compose.yml:54`, `:68`, `:132`, `:142`); `CMD` is `node apps/api/src/main.ts`.
  - `tools/dev-setup.sh` calls only `node`, `sed`, `grep` and `echo`, under `#!/bin/sh`.
  - The health checks in compose do not use pnpm, npm or npx.
  - There is no `child_process`, `spawn`, `execFile` or `fork` in `apps/*/src` or `packages/*/src`. The six files my wider pattern matched have no such line; the matches were on `exec(`, I guess a regular expression's.
  - No document tells anyone to run `docker compose run` or `exec` with pnpm; the only instruction is `README.md:131`, `docker compose up --build`.
  - The Makefile's `pnpm run …` targets are for the host, not the image.
- **The final stage matches the dashboard's.**
  - The `rm -rf` line is identical (`Dockerfile:29-30` and `apps/dashboard/Dockerfile:44-45`).
  - From memory of `node:22-slim`, that list is complete for npm, npx, corepack and yarn. The final stage never runs `corepack enable`, so it has no pnpm shim and no corepack cache.
  - `ENV NODE_ENV=production`, `WORKDIR /app`, `USER node` and `CMD` are unchanged in the final image.
- **`COPY --from=install /app /app` is sound (reasoning, not built).**
  - Stage 1 runs as root and there is no `--chown`, so the files are root's, as before.
  - Copying a directory keeps the symlinks inside it. pnpm's links are relative and the path is the same `/app` in both stages.
  - `.dockerignore` governs the build context, so it still applies to stage 1's `COPY . .`.
  - CI's end-to-end run passing agrees with all of this.
- **`package.json`:** only line 7 changed.
  - No `engines.pnpm` exists in any `package.json`.
  - No other live file names 10.28; the remaining mentions are historical (reviews, the U6 note, the ADR table, see P5).
- **Lockfile:** `lockfileVersion: '9.0'`, which is the format pnpm 9 and 10 write, and `--frozen-lockfile` passed under 10.34.10 as given.
- **`pnpm-workspace.yaml`:** it holds only `packages` and `ignoredOptionalDependencies: [sharp]`. From memory, I know of no change to either between 10.28 and 10.34; I have not read the changelog.
- **CI step:** same action commit (`11983a51…`, v7.4.3) and the same four inputs as the dashboard's step.
  - `image: polyglot-sales-agent:dev` equals `docker-compose.yml:15`, the `x-product` anchor.
  - It runs after `docker compose up --build` and the end-to-end script, and before the log and teardown steps.
  - The edited comment ("only, not for secrets") is true, and so is the new one.
- **STATUS entry:** supported by the diff and the given facts, apart from P2. It says the advisories were not read.
- **The note's edited sentence (lines 463-465):** true.

---

## Author's response

No High and no Medium finding. **The fixes were checked by the author
only,** and what touches the image by CI's build.

| Finding | Response |
| --- | --- |
| P1 Low | Fixed: the note's sentence is in the past and names #405; the new STATUS entry says the lines above it are true of their day only |
| P2 Low | Fixed in the new entry: npm, corepack, yarn and pnpm, and that the base image's `apt` and `dpkg` remain |
| P3 Low | Fixed: `package.json` names pnpm with the SHA-512 of its package, read from the registry. Corepack checks it at an image build. **Tried here with a wrong hash: a pnpm that switches itself to the named version did not refuse it,** so on a developer's machine the hash is a record, not a check. STATUS says so |
| P4 Note | Done: the product's scan runs also when the scan before it failed |
| P5 Note | Not changed: amendments are how this record is kept |
| P6 Note | Confirmed by the author: "Grype 0.122.1" is in the scan's own log ("Installing grype v0.122.1"); the licence, the date and the registry's `latest-10` tag were read from the registry on 2026-12-21. The amendment now says what was read from where |
| P7 Note | Not changed. CI's `make check` jobs passed on the commit; which pnpm they ran was not read from their logs |
