# Gate 4 review: the operator's program reads a file and asks for a role (#324, G15 and G16)

Date: 2026-12-02. Reviewed: pull request #372 as first committed. The
reviewer was an independent agent that wrote none of it, working in a
copy of the repository with no network. The report is below as it was
returned, unedited. The author's response follows it.

## The report

GATE 4 REVIEW, commit cd0dd3b (#324 G15/G16). No High findings.

R1 (Medium) - G15 is not pinned by any test. Mutant A (readFile put back to `readFileSync` of the whole input, then refuse by length) passes the "profile load reads a real file..." test. All three "too large" cases assert only the exit status and message, which are identical for a bounded and an unbounded read.
Change: export `readFile` (or move it to a module without top-level side effects) and unit-test it. Feed `/dev/zero` or an endless producer (`yes |`) with a timeout: the old code never returns on those, the new one refuses.

R2 (Medium) - the EAGAIN branch is a busy loop, new in this commit. With a non-blocking stdin pipe left idle for 4 s, the new program used 4.11 s of CPU and was still alive; the old one failed at once with "--file could not be read" (0.31 s). If the writer never writes or closes, it spins forever at 100% of a core. The read is still bounded, so it is not High.
Change: sleep between retries (`Atomics.wait` on a SharedArrayBuffer, about 10-50 ms) and give up after a deadline, or treat EAGAIN as "could not be read" as before.

R3 (Low) - `child.stdin?.on("error", () => undefined)` applies to every `program()` call and swallows any stdin error, not only EPIPE. Status and stderr assertions still catch real failures.
Change: ignore only `EPIPE`/`ECONNRESET` and rethrow the rest.

R4 (Low, note) - `PROFILE_FILE_MAX_BYTES` is 1,000,000 (packages/core/src/profile.ts:10), not 256 KiB as the brief says. One 1 MB zero-filled allocation per run, called once; harmless.

Could not fault:
- Bounds: `/dev/zero`, `yes |` on stdin and a FIFO fed by `yes` all end with "--file is larger than 1000000 bytes". A file that grows after fstat is capped by the buffer. Partial reads accumulate correctly.
- `EOF` is a real Node error code on Windows for a closed pipe.
- Directory and missing file give "ops: --file could not be read" plus usage, identical to HEAD~1 (commands.ts catches around line 472). No path or content is printed on any path tried.
- `-` with stdin closed (`<&-`) or `/dev/null`: fstat succeeds, empty input, "the file is not JSON".
- The descriptor is closed in `finally`; fd 0 is rightly left open.
- G16: `app()` runs before `recorded`, whose first statement is the 'started' INSERT (packages/db/src/operator.ts:49). The early pool is closed in main.ts `finally`. `app()` is used only at commands.ts 496 and 521-522, and both commands pass `true`. Message and exit status 1 are unchanged; `databaseReady(cross)` still runs first.
- Mutant B (`needsApp` false for `profile show`) is killed: operator_log count 4 vs 2. The same count assertion covers `profile load`.
- STATUS entry: every statement is borne out.

Not tested: a file without read permission (the sandbox runs as root, so chmod 000 has no effect), stdin as a TTY, Windows, and a `--file` FIFO with no writer (`openSync` blocks, as before the commit).

Ran: `git show HEAD`; `pnpm exec vitest run apps/ops` (84 passed, 10 s); mutants A and B with `-t "profile load reads a real file"`; manual runs of apps/ops/src/main.ts and the HEAD~1 copy for the cases above; a Python harness for the non-blocking pipe. All files restored, `git status` clean. Scratch files are in /tmp/rv-scratch, outside the repo.

## Author's response

No High finding, so no narrow review. Every fix is **checked by the
author only**.

| Finding | Severity | Response |
| --- | --- | --- |
| R1 | Medium | A test names `/dev/zero` as the file: it has no end and no size to ask, and is refused by its size. With the whole file read first it cannot be |
| R2 | Medium | Fixed: the branch is gone. A pipe with nothing ready is "could not be read" at once, as before this change |
| R3 | Low | Fixed: only a closed pipe is passed over |
| R4 | Low | Right: 1,000,000 bytes. The brief to the reviewer was wrong, not the code |
