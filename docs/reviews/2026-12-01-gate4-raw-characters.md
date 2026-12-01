# Gate 4 review: the check for raw control and format characters (#326, G13)

Date: 2026-12-01. Reviewed: pull request #370 as first committed. The
reviewer was an independent agent that wrote none of it, working in a
copy of the repository with no network. The report is below as it was
returned, unedited. The author's response follows it.

## The report

GATE 4 REVIEW, #326 raw-characters check (HEAD 6abaa2d). No High findings. Three Medium, five Low.

FINDINGS

R1 Medium. Three behaviours of `checkRawCharacters` have no test that fails when they break. All 5 tests still pass under each mutant:
- stale-exception check disabled (`if (!held)` -> `if (false)`), so "an exception that excepts nothing is a problem" is implemented but untested;
- `ignoreBOM: true` -> `false` (leading BOM stripped, so a BOM-led file passes);
- the "is not UTF-8 text" problem dropped.
Change: give `checkRawCharacters` an injectable allowed list and test it on a temp git repo holding a BOM-led file, an invalid-UTF-8 file and a stale exception.

R2 Medium. U+2028/U+2029 (Zl/Zp) are not reported. They fit the stated purpose ("shows as nothing, or as something else") and can split a line a check reads. Also unreported: variation selectors U+FE00-FE0F and U+E0100 (Mn), U+034F, the Hangul fillers U+3164/U+115F, U+FFFC, and Zs spaces (U+00A0 is deliberately allowed by a test). None is claimed, so not High. Change: add `\p{Zl}|\p{Zp}` and say in the comment which invisible characters are left out.

R3 Medium. The check reads the working tree, not the index or HEAD. A file staged with U+200B but clean (or deleted) on disk passes, and untracked files are not read. CI is sound because it runs on a fresh checkout. Related: only `prompts/**` has `eol=lf` in `.gitattributes`, so a checkout with `core.autocrlf=true` fails on every file. Change: `* text=auto eol=lf`, or document it.

R4 Low. A tracked symlink is followed: target content is reported under the link's path, a link to a directory gets the misleading "is not UTF-8 text", and a dangling link is skipped silently. Change: skip mode 120000 via `git ls-files -s`.

R5 Low. `git ls-files` is relative to cwd, so run from a subdirectory it checks only that subtree. The self-test runs `check-docs.ts` in a scratch root copied from the repo; I did not locate `$scratch`. If it is outside the work tree, this check now throws "not a git repository" there and the traceability self-test would pass only if the expected text still appears. I did not run `make selftest`.

R6 Low. Outside a git repository the check throws a raw stack rather than a problem line. The Dockerfile does not run it and `.dockerignore` drops `.git`, so nothing is affected today.

R7 Low. STATUS says "No tracked file holds a raw control or format character", but one does (the exception, named two sentences later). It also omits private-use characters and the non-UTF-8 failure.

R8 Low. `maxBuffer` is the default 1 MiB; `git ls-files -z` is 32,169 bytes for 748 files, about 3% of it. Setting it explicitly would remove a future ENOBUFS.

COULD NOT FAULT
- Regex: across every code point (Node 22.23.4, Unicode 17) there were 0 misses and 0 extras against Cc-minus-LF/TAB, Cf and Co. LF and TAB pass; CR at a line end is reported on both lines of a CRLF file.
- Reported with correct code point and line, never printed: leading BOM (kept by the decoder), U+200B, NUL, U+180E, tag characters U+E0001-E007F, supplementary private use, and a hit on line 500,001 of a 50 MB string.
- Invalid UTF-8, an encoded lone surrogate and an unlisted binary (`.wasm`) fail as "not UTF-8"; `.PNG` is skipped case-insensitively; paths with a space and an Arabic name work via `-z`.
- Mutants dropping `\p{Cf}`, dropping `\p{Co}`, or applying the exception to every file are all killed.
- The exception is true: line 43 of the report holds exactly one raw U+00AD in a reviewer's example.
- Both new files are pure ASCII; `node tools/check-docs.ts` prints ok, exit 0.
- CI: the `check` job uses actions/checkout with `fetch-depth: 0` on ubuntu-latest, so git and a repository are present.

NOT VERIFIED
- Node 26: only Node 22 is installed here. Cc and Co are fixed sets; Cf can only gain newly assigned characters, which makes Node 26 at most stricter.

RAN
`git show HEAD`; read Makefile, ci.yml, Dockerfile, .dockerignore, .gitattributes, selftest; a probe script (31 code points, exhaustive sweep, 13 temporary tracked files including symlinks, a deleted file and a staged-vs-disk mismatch); vitest baseline plus 6 mutants; `node tools/check-docs.ts`. All probes removed, source restored, `git status` clean.

## Author's response

No High finding, so no narrow review. Every fix is **checked by the
author only**.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | Medium | Fixed: the list of exceptions can be handed in, and a test makes a repository with a file that begins with a byte-order mark, one that is no UTF-8, a link, a file that is gone and two exceptions that except nothing |
| R2 | Medium | Fixed for the line and the paragraph separator. The comment names what is not looked for |
| R3 | Medium | Said, not changed: the function's comment and STATUS say it reads the working tree. Line ends for every file (`.gitattributes`) are left as they are: that is a change to how every clone checks out, for its own pull request |
| R4 | Low | Fixed: a link is not followed |
| R5 | Low | `make selftest` passes with the check in place (it ran in `make check`); with R6 a root that is no repository gives a line and not a fault |
| R6 | Low | Fixed: one problem, nothing thrown |
| R7 | Low | Reworded |
| R8 | Low | Fixed: 64 MiB |
