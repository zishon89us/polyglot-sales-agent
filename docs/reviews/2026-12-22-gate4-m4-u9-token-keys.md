# Gate 4 review: M4 unit U9, the key and the stored form of a channel's token (the report, the answers, and the narrow check)

The report of an independent reviewer (a subagent that did not write the
code, working in a copy with no network), saved as it was handed back.
The author's response follows it, and then the narrow check of the one
High finding.

---


- **Date:** 2026-12-22. Reviewed in `/tmp/review-keys`; `git status --short` is empty at the end; scratch files outside the copy are deleted.
- **Verdict:** the cryptography and the stored form match K1 and K2, and the independent E1 vector matches. There is one High finding by this gate's definition (a test row that cannot fail), four Medium, and the rest Low or Note. No token, secret or key leak was found.

## What was run

| Command | Result |
| --- | --- |
| `pnpm exec vitest run packages/db/src/credentials.test.ts` | 1 file, 37 tests passed |
| `pnpm -s run typecheck` | Fails with 525 errors. They start from `TS2307 Cannot find module '@polyglot-sales-agent/...'` (the linked `node_modules` layout) and what follows from it; none names `credentials.ts`, `credentials.test.ts` or `index.ts`. Typecheck is therefore **not verified** here. |
| `pnpm exec biome ci --error-on-warnings` on the three changed `.ts` files | Clean |
| Scratch script (`node --experimental-strip-types`, outside the copy) | Hand-made HKDF and AES-GCM vector; 33 hostile `stored` values; 6 hostile `owner`/`keys` values; 23 key lists; 24,000 random short base64url strings |
| Mutants of `credentials.ts` | 41, one vitest process at a time, each restored: 37 killed, 4 survived |

## What was NOT checked

- The whole test suite, `make check`, and lint on the whole repo.
- A valid typecheck (see above).
- Where the author's Python vector came from; I only derived a second one.
- Timing side channels, and Node's and OpenSSL's internals.
- Whether a repo-wide test forbids relative imports across packages: I grepped for one and found only package-specific ones, which is not exhaustive.
- Anything about callers, tables or migrations, since none exist in this slice.

## Independent vector (question 2)

**It matches.** I derived the key by hand with `createHmac`: extract is `HMAC(salt="k1", ikm=secret)`, expand is `HMAC(prk, "psa channel credentials v1" || 0x01)`. The AAD, built by hand, is `02 "v1" 02 "k1"` followed by the 16 tenant bytes and the 16 account bytes (38 bytes). With nonce `00..0b` and `createCipheriv("aes-256-gcm")`, the result is `v1.k1.AAECAwQFBgcICQoL.bAN2NPMB7FYS6oQZRI5mUZIg3bzzNwn1deG83qncL8BLmm38BQ`, identical to `credentials.test.ts:32`.

## Findings

### G1. High (by this gate's definition; the code itself is right): the "five parts" row of E2 cannot fail

- **Evidence:** mutant M15 (`parts.length !== 4` changed to `parts.length < 4`) survives. The row at `credentials.test.ts:79` is `v1.k1.AAECAwQFBgcICQoL.abc.def`. Its fourth part is 2 bytes, so it is refused by the length bound at `credentials.ts:212` whatever the count of parts.
- **Effect:** under the mutant, a valid value followed by `.anything` would decrypt. Nothing holds K2's "exactly four parts", though E2 names it.
- **Fix:** add a row made of the E1 vector plus `.abc`, and one of a freshly sealed value plus `.`, each expected `malformed`.

### G2. Medium: the exported constructor of `CredentialKeys` skips every check of K3 and can produce a stored form that is not K2's

- **Evidence:** `credentials.ts:44` is public, the class is exported from `index.ts`, and the constructor validates nothing. In the scratch run:
  - `new CredentialKeys([["BAD ID that is long","x"]])` sealed a value beginning `v1.BAD ID that is long.`, with a 1-byte secret.
  - An id of 300 characters sealed too. `Buffer.from([keyId.length])` at line 128 then wraps modulo 256, so the "length in one byte" no longer delimits (reasoning).
  - An id containing `.` would give a value of five or more parts that `openToken` can never read (reasoning).
- **Limit:** nothing calls it today. The doc comment says "Use `readCredentialKeys`", which is advice and not a guard.
- **Fix:** move the checks into the constructor, or make it private behind a static factory used by `readCredentialKeys`, or at least throw there when the id fails `KEY_ID` or the secret is under 32 bytes. Add a test.

### G3. Medium: `openToken` reports a caller's fault as `not-authentic`

- **Evidence:** the `try` at `credentials.ts:221-233` wraps `authenticated(keyId, owner)`. In the scratch run, an owner whose tenant id is `"X"`, upper-case, the number 5, or `undefined` altogether each returned `{ok:false, why:"not-authentic"}`. `sealToken` throws for the same inputs (lines 112-115).
- **Effect:** a programming error in a future caller, such as passing the wrong column as `accountId`, would surface as `credentials-unreadable` on every send. K17 says that changes nothing and tells nobody. The comment at line 231 ("The tag did not hold") is false for these cases.
- **Fix:** build the AAD before the `try`, so a non-UUID owner throws as in sealing. Keep only `setAuthTag`, `update` and `final` inside it. "Never throws for a stored value" still holds. Test both.

### G4. Medium: nothing tests that a secret pasted where an id belongs is withheld

- **Evidence:** mutant M30 (the message includes `${id}`) survives. The comment at `credentials.ts:89` states the property, and the E4 rows only search messages for the secret constants; none puts one before the colon.
- **Today's behaviour is correct:** `supersecretpastedhere-…:<secret>` was refused by position only.
- **Fix:** add an E4 row `${SECRET_ONE}:${SECRET_TWO}` (an id with hyphens) and a row with a valid short id, asserting the message holds neither.

### G5. Medium: STATUS and the module comment claim more of K3 and E4 than the slice has

- **Evidence:** the STATUS entry says "the note's K1 to K3, cases E1 to E4". Two parts of K3 are absent: the refusal of `local-only` in production, and the start-up line naming the key ids. E4's "`local-only` in production" case has no test.
- **Evidence:** the comment at `credentials.ts:71-72` says, in the present tense, that the placeholder "is asked where every other secret is (`productionProblems`), by the caller". No caller exists, and `packages/core/src/environment.ts` has no mention of the setting. `productionProblems` scans whatever is in `facts.secrets`, so it will work only if each of the three processes passes the whole setting.
- **What is honest:** STATUS does say "Nothing calls it yet: no process reads the setting".
- **Fix:** in STATUS, say "K3 except the production refusal and the start-up line of ids; E4 except its production case; both come with the first caller". Put the comment in the future tense. Track it so the first caller cannot forget.

### G6. Low: `sealTokenWithNonce` is an exported fixed-nonce entry point with no guard against a second caller

- **Evidence:** it is not in `index.ts` (checked, lines 19-29). The `exports` map in `packages/db/package.json` has only `.`, `./operator` and `./testing`, so `@polyglot-sales-agent/db/src/credentials.ts` does not resolve as a package path.
- **Evidence:** relative deep imports into `packages/db/src` do resolve and are already used elsewhere (`tools/e2e.test.ts:13`, `apps/dashboard/browser/journey.browser.test.ts:24`). The boundary tests I found are specific to the channel, the packs, the dashboard and the operator. Inside `packages/db` nothing stops a sibling module.
- **Callers today:** `credentials.ts:167` and the test file only (grep).
- **Risk:** small and accidental. A reused nonce under one key breaks GCM for those values.
- **Fix:** a test that reads every `.ts` file outside `node_modules` and expects the name `sealTokenWithNonce` in exactly `credentials.ts` and `credentials.test.ts`.

### G7. Low: a `CredentialKeys` object is not frozen

- **Evidence:** `keys.ids = ["zz"]` succeeded at runtime (`Object.isFrozen(keys)` is false; only the array is frozen). `sealToken` then throws "no key". Assigning another held id would make an old key the encrypting one.
- **Limit:** no key material is reachable this way.
- **Fix:** `Object.freeze(this)` at the end of the constructor, with a test.

### G8. Low: two weak spots in the tests

- **Upper-case UUID:** mutant M36 (the UUID pattern made case-insensitive) survives. The bytes would be the same, so it is strictness only. Add `expect(() => sealToken(one, {...OWNER, tenantId: OWNER.tenantId.toUpperCase()…}, TOKEN)).toThrow(/UUID/)` with an id that has letters, plus a hyphen-less one.
- **Vacuous block:** `credentials.test.ts:149-153` is a `try/catch` whose assertion sits in the `catch`. If nothing throws, nothing is asserted. Use `expect.assertions` or capture the error and assert it is defined.

### G9. Low: what `readCredentialKeys` accepts as a secret

Accepted in the scratch run:

| Input | Why it matters |
| --- | --- |
| A secret ending in U+200B (zero-width space) | `\s` does not cover it; invisible in a paste |
| A secret containing NUL | A control character |
| A secret ending in a lone surrogate | Encoded as U+FFFD, so two different settings derive one key |
| `k1:"<secret>"`, quotes included | A quoting difference between how the three processes are given the setting would give different keys under one id, seen as `not-authentic` |
| `k1:<s>;k2:<s>` | A list separated by semicolons is taken as one key |

- The note says only "no comma and no white space", so none of this contradicts it.
- **Suggestion:** restrict a secret to printable ASCII without spaces (`/^[\x21-\x7e]+$/`), which covers base64 and base64url, and say so in K3.

### G10. Note: tokens that are not well-formed text

- A token with a lone surrogate is sealed as U+FFFD and reads back as a different string from the one given (scratch run).
- `plain.toString("utf8")` at line 229 would replace invalid bytes silently. That is reachable only for a value sealed elsewhere with the same key and AAD, so it does not matter for values this module wrote.
- K5 restricts tokens to printable ASCII at the route. The module does not enforce it, so a second writer (`ops`) relies on the shared storing function doing so.

### G11. Note: the `BASE64URL` pattern is redundant

Mutant M14 (dropping it) survives, and I believe it is an equivalent mutant: the re-encode comparison alone refuses `+`, `/`, `=`, white space and every other character, since re-encoding never reproduces them. Keep it as a second check; no test can tell the two apart.

### G12. Note: remaining observations

- **Placement:** `packages/db` importing only `node:crypto` is consistent with the dependency rule (`architecture.md:220`: `core` imports nothing, no package imports `apps`, the core never imports a pack). It is not a blocker. A separate package would keep crypto out of a package named for the database, at the cost of one more workspace.
- **Public constant:** `CREDENTIAL_SECRET_MIN_BYTES` is exported from `index.ts` with no user yet.
- **Casts and suppressions:** no lint suppressions. `as` appears only in the test (lines 60 and 122); the second is needed to pass non-strings.
- **Test data:** every secret and token carries `local-only` or is a run of `x`; nothing looks real.
- **Derived keys:** they stay in memory as Buffers for the process's life and are never zeroed, as K1 says ("kept in the process").
- **Large input:** `openToken` on a 1 MB string of dots allocates a million-element array before refusing. It is bounded by the column in practice.

## Mutant table

| # | Mutant | Result |
| --- | --- | --- |
| M01 | Drop `setAAD` on seal and open | Killed (3 tests) |
| M02 | AAD without the account id | Killed (2) |
| M03 | AAD without the tenant id | Killed (3) |
| M04 | AAD without the key id and its length | Killed (1, the vector) |
| M05 | AAD without the version | Killed (1, the vector) |
| M06 | Tenant and account swapped in the AAD | Killed (1, the vector) |
| M07 | AAD without the two length bytes | Killed (1, the vector) |
| M08 | HKDF info label changed | Killed (1) |
| M09 | HKDF salt empty | Killed (1) |
| M10 | HKDF salt and info swapped | Killed (1) |
| M11 | SHA-256 of the secret instead of HKDF | Killed (1) |
| M12 | Nonce length 16 | Killed (2) |
| M13 | Skip the canonical re-encode check | Killed (1) |
| M14 | Skip the base64url alphabet pattern | **Survived**: equivalent, see G11 |
| M15 | Accept four or more parts | **Survived**: see G1 |
| M16 | Accept any version | Killed (2) |
| M17 | No key id pattern on open | Killed (2) |
| M18 | Lower bound is the tag only | Killed (1) |
| M19 | `>` to `>=` on the maximum | Killed (1) |
| M20 | No maximum on open | Killed (1) |
| M21 | `unknown-key` reported as `malformed` | Killed (2) |
| M22 | No catch in open (rethrow) | Killed (2) |
| M23 | Encrypt with `ids[1] ?? ids[0]` | Killed (1) |
| M24 | Encrypt with the last key | Killed (1) |
| M25 | All-zero nonce in `sealToken` | Killed (1) |
| M26 | Secret minimum 31 | Killed (2) |
| M27 | Secret length in characters, not bytes | Killed (1) |
| M28 | No duplicate-id check | Killed (1) |
| M29 | No white-space check | Killed (2) |
| M30 | Error message names the id | **Survived**: see G4 |
| M31 | Error message names the pair | Killed (1) |
| M32 | Split at the last colon | Killed (1) |
| M33 | No token maximum on seal | Killed (1) |
| M34 | Empty token allowed on seal | Killed (1) |
| M35 | UUID check dropped | Killed (1) |
| M36 | UUID pattern case-insensitive | **Survived**: see G8 |
| M37 | Derived keys as a non-enumerable property | Killed (1, `inspect` with `showHidden`) |
| M38 | Tag of 12 bytes | Killed (2) |
| M39 | Failure object carries the stored value | Killed (2) |
| M40 | Nonce length not checked on open | Killed (2) |
| M41 | Key id up to 17 characters | Killed (1) |

## What holds

- **AES-256-GCM (K1):** a 32-byte key, a 12-byte nonce from `randomBytes`, `authTagLength: 16` on both sides, `setAAD` before `update`, the tag appended after the ciphertext, and the tag set before `final()`, which verifies it (`credentials.ts:155-157`, `222-228`).
- **HKDF (K1):** `hkdfSync("sha256", ikm=secret, salt=id, info=label, 32)` is in the right order, and `Buffer.from` over the returned `ArrayBuffer` is correct. The hand-made vector confirms it.
- **Authenticated bytes (K1):** exactly as the note says, and unambiguous for every id `readCredentialKeys` allows (1 to 16 ASCII characters, a one-byte length, two fixed 16-byte fields). Upper-case, hyphen-less, braced, and space- or newline-wrapped UUIDs are refused on sealing.
- **Stored form (K2):** `v1.<id>.<nonce>.<ct+tag>`, base64url without padding. Reading refuses padding, the other alphabet, another spelling of the last bits, 11- and 13-byte nonces, tag-only values, over-long values, a leading space and a trailing newline (the `$` in `KEY_ID` does not let `k1\n` through). None of 24,000 random strings of lengths 1, 2, 3, 5, 6 and 7 with length mod 4 equal to 1 passed as canonical.
- **No throw from `openToken`:** 33 hostile `stored` values returned a result, including non-strings, a `String` object, a Symbol, a BigInt, an object with its own `split`, a Buffer, lone surrogates and megabyte inputs. `__proto__` and `constructor` as key ids are `malformed` and `unknown-key`. Plain-object and `null` keys give `unknown-key`.
- **No secret in messages or results:** errors are fixed strings plus a position, and results hold only `why`.
- **Key handling:** `Object.keys` is `["ids"]`, there are no symbols, the prototype has only `constructor`, and `JSON.stringify` and `inspect` with `showHidden` show ids only. A `structuredClone` loses the keys and reads as `unknown-key`. The WeakMap is not exported.
- **Nonce reuse:** `sealToken` is the only non-test caller of the fixed-nonce function. Random 96-bit nonces under one key stay within the usual 2^32-encryptions bound by a very wide margin for one encryption per save (reasoning). The id as salt means one secret under two ids gives two keys (tested in E2).
- **`readCredentialKeys`:** a trailing comma, a leading or trailing space, an empty pair, a 17-character id, a non-ASCII id, a duplicate id, 31 bytes, `=` instead of `:`, and capitals are refused. Secrets containing `:` or `=`, and 16 two-byte letters (32 bytes), are accepted. Messages name the setting and the position only.

---

## Author's response

| # | Answer |
| --- | --- |
| G1 (High) | Fixed. Two rows: the fixed vector with `.abc` after it, and with a dot after it. **The author ran the mutant** (`!== 4` made `< 4`): both rows fail; restored, all pass. A narrow check by an independent reviewer follows below. |
| G2 | Fixed. The class's constructor holds the same rule (an id's form, no repeat, a secret's characters and length, a list that is not empty) and refuses in one sentence that names no pair. A test. |
| G3 | Fixed. What is authenticated is built before the `try`, so an owner whose ids are not UUIDs throws when reading as it does when sealing. A test, with upper case and no hyphens (G8). |
| G4 | Fixed: a row with a secret where an id belongs, and one with a well-formed id that looks like a secret; the message holds neither. |
| G5 | Fixed. STATUS says which parts of K3 and E4 are not in this slice; the module's comment says they are owed by the first process that calls it. They are the next pull request's of part one to carry; issue #415 stays open. |
| G6 | Fixed: a test walks every source file of `apps`, `packages`, `evals` and `tools` and expects the function's name in its module and its test alone. |
| G7 | Fixed: the object is frozen. A test. |
| G8 | Fixed: the cases above; the block that could assert nothing is gone. |
| G9 | Fixed: a secret is printable ASCII with no space (and no comma), and the note's K3 says so. A zero-width space, a NUL and letters outside ASCII are refused. A semicolon-separated list and quotes are still taken as part of one secret: they are printable. Said here; not changed. |
| G10 | Not changed. A token's characters are the storing function's to check (K5), which does not exist yet. |
| G11, G12 | Read. `CREDENTIAL_SECRET_MIN_BYTES` stays exported for the message a caller may want to write. |

The fixes other than G1's were **checked by the author only**: the
file's tests (47), the type check, and `make check`.

---

# Narrow check: the fixes to the Gate 4 review of the token keys (M4 unit U9)

- **Date:** 2026-12-22. Worked only in `/tmp/review-keys2`; `git status --short` is empty at the end.
- **What I ran:** `pnpm exec vitest run packages/db/src/credentials.test.ts`, one process at a time, once unmutated and once per mutant (19 mutants, each restored with `git checkout`). Five tool calls.
- **Baseline:** 47 tests, 47 pass.

## Verdicts

| Finding | Verdict | Mutant and result |
| --- | --- | --- |
| G1 (High) | **Fixed** | `parts.length !== 4` made `< 4`: 45 pass, 2 fail. The failing rows are 3 (the fixed vector with `.abc` after it) and 4 (the fixed vector with a dot after it); both get `ok: true` where `malformed` is expected. K2's "exactly four parts" is now held by tests that fail for this mutant. The old "five parts" row still cannot fail, which does no harm. |
| G2 | **Fixed** | The `throw` in the loop removed: 1 fails ("the class itself holds the rule…", at the `BAD ID` pair). `Object.freeze(this)` removed: the same test fails at `Object.isFrozen`. |
| G3 | **Fixed** | `const bound = …` moved into the `try`: 1 fails ("an owner whose ids are not UUIDs…": `not-a-uuid: expected [Function] to throw`). |
| G4 | **Fixed with a remaining point** | See below. |
| G6 | **Fixed with a remaining point** | `// sealTokenWithNonce` appended to `packages/db/src/settings.ts`: 1 fails ("the nonce can be given by one function only…", 3 files where 2 are expected). |

### G2, each check on its own
I also removed each constructor check singly, and the same test fails every time:
- the empty-list check (fails at `[]`)
- the `KEY_ID` check (fails at `BAD ID`)
- the repeat check (fails at the two `k1` pairs)
- the `SECRET` check (fails at the secret with a trailing space)
- the length check (fails at `short-local-only`)
- both `typeof` checks (fails at `[7, …]`, with a `TypeError` in place of the rule's sentence)
- the message made to include `${id}` (fails on `BAD`) or `${secret}` (fails on `local-only`)

### G4, the remaining point
- **Held:** `${id}` added to the id-form message (words kept) fails only the new row with a secret in the id's place. `${id}` added to the "shorter than" message fails the `localonlysecret1:short-local-only` row. `${pair}` added to the "not written id:secret" message fails 1.
- **Not held:** `${id}` added to the "used twice" message, and to the "not printable ASCII" message, each leave 47 of 47 passing. Every row for those two messages uses the id `k1`.
- **Why it matters little:** an id reaching those two messages is already well-formed, so the exposure is the same as the "shorter than" row that is tested.
- **A reporting note:** my first id-form mutant put `${id}` inside the words "id is not" and failed 5 rows for that reason alone; I discarded it for the cleaner one above.

### G6, the remaining points (both Low)
- The walk reads only `.ts`, `.tsx`, `.mts`, `.js` and `.mjs`, so a `.cjs`, `.cts` or `.jsx` file would not be seen. None exists today under `apps`, `packages`, `evals` or `tools`. I read this from the pattern and did not run it.
- The test holds the name, not the reach: an `export *` from `credentials.ts` would export the function without naming it. Today `packages/db/src/index.ts` lists its exports by name and omits `sealTokenWithNonce`.

## New findings caused by the fixes

No High or Medium finding.

- **Low: the constructor's rule is slightly wider than the reader's.** `SECRET` (`[\x21-\x7e]+`) admits a comma, which `readCredentialKeys` can never yield because it splits on commas first. A direct caller can therefore build a key the setting cannot express. Suggested change: exclude the comma in `SECRET`, or say in the constructor's comment that the comma is the reader's concern only.
- **Low: the G4 test gap above.** Suggested change: add two rows, `localonlysecret1:<secret with a space>` and `localonlysecret1:<secret>,localonlysecret1:<secret>`; the existing loop already checks that `localonlysecret1` is absent from the message.
- **Low: the G6 extension gap above.** Suggested change: add `cjs`, `cts` and `jsx` to the walk's pattern.

### The three questions asked
- **Does the constructor's error leak an id or a secret?** No. Both messages are fixed strings. A pair that is not an array, or a list that is not one, gives the runtime's own `TypeError` from destructuring or `.length`; by reading, those do not include a value, and I did not run that case.
- **Does `Object.freeze(this)` break `DERIVED.set(this, …)`?** No. A WeakMap key need not be extensible; the set and the assignment of `ids` both come before the freeze. `DERIVED` is declared after the class but only read when a constructor runs, and nothing constructs during module load. The baseline run exercises all of this (`sealToken` on the frozen object passes).
- **Does the printable-ASCII rule reject anything base64 or base64url needs?** No. `A–Z a–z 0–9 + / = - _` all lie in `\x21–\x7e`. The test at lines 258–262 covers a colon and `=`; `+`, `/`, `-` and `_` are not exercised by a test, which I judge from the pattern only.
- **The `try` block in `openToken`:** now holds only the decipher calls. A wrong owner UUID throws before it, and only after the format and unknown-key checks, so a malformed value or an unknown key with a bad owner still returns its result and does not throw. That matches the function's comment.

---

## Author's response to the narrow check

No High finding is open. The three Low points are fixed: the secret's
pattern leaves the comma out; two rows put a long id before a secret
with a space and before a repeated id; the walk reads `.cts`, `.cjs`
and `.jsx` too, and a row holds every character of base64. That an
`export *` would export the function without naming it is not guarded.
**These last changes were checked by the author only**, with the
file's tests, the lint and the type check; the whole of `make check`
ran on them in CI, not locally.
