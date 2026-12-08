---
status: "proposed by the agent; accepted when the maintainer merges it"
date: 2026-12-08
decision-makers: "the maintainer, on the agent's proposal (decisions row 65)"
---

# Channel credentials are encrypted with one key from the environment

## Context and Problem Statement

From M4 an owner enters their WhatsApp credentials, and the product
stores them (US-D6, 3). NFR-S5 asks that they be encrypted at rest with
a key held outside the database. Which cipher, where is the key, and
how is a key replaced?

## Decision Drivers

- A copy of the database alone must not give anyone a tenant's
  credentials.
- Version 1.0 runs with no outside account (NFR-M4), so no key manager.
- One tenant's stored value must be useless in another tenant's row.
- As little cryptography as possible is this project's own.

## Considered Options

- AES-256-GCM from Node's `crypto`, with a key from the environment
- A cloud key manager
- Encryption inside PostgreSQL (`pgcrypto`)

## Decision Outcome

Chosen option: "AES-256-GCM from Node's `crypto`, with a key from the
environment". The maintainer agreed to the proposal on 2026-12-08
(row 65).

Specifics:

- **The key** is 32 random bytes, written in base64, given to
  `apps/api` and `apps/worker` in the environment, with an identifier
  of the operator's choosing: one to sixteen lower-case letters, digits
  or hyphens, and nothing else, since it is written into the stored
  string and into errors. It is never written to the database or to a log. It is a
  different key from every other secret the product holds.
- **Each value is encrypted by itself** with a fresh 12-byte random
  nonce. The tenant's identifier and the channel account's identifier
  are bound in as associated data, so a stored value copied to another
  row does not decrypt.
- **Stored as one string** that names its version and its key:
  `v1:<key identifier>:<nonce>:<tag>:<ciphertext>`.
- **A value is decrypted only by the worker:** to call the channel,
  and for the daily check and a check an owner asks for, which are
  jobs. `apps/api` holds the key so that it can encrypt what an owner
  enters, and never calls the decrypting function; a test on its
  imports holds that. Whether the first verification, before a value is
  stored, is made by the API or by a job is M4 unit U9's design note's
  (#178). No route returns a value;
  the dashboard is shown the last four characters, kept beside the
  encrypted value when it is stored (US-D6, 3; the API's section 6).
- **The example file's value is not a key.** It is a phrase that
  carries the mark `local-only`, as that file's other placeholders do.
  Outside production such a value is turned into a key by SHA-256, so
  that the local stack runs. In production the guard of #165 refuses
  any value with that mark, and anything that is not 32 bytes in
  base64, **in both processes.**
- **Replacing a key is written down and not built.** It needs: the new
  key set as current and the old one given as a second, read-only key;
  every value encrypted again; the old key removed. Version 1.0 reads
  one key and has no command to encrypt again, so a key cannot be
  replaced without downtime and a script. That is a stated limit, for
  M6's runbook.

### Consequences

- Good, because a database copy without the environment holds no
  credential.
- Good, because nothing is added: the cipher is the standard library's.
- Bad, because whoever can read the process's environment can decrypt
  everything. A key manager would narrow that to whoever may call it.
- Bad, because a lost key loses every tenant's credentials; each owner
  would enter theirs again.
- Bad, because rotation is a procedure on paper.

### Confirmation

By the end of M4: a round-trip test; a value moved to another tenant's
row fails to decrypt; a changed byte fails; a value under an unknown
key identifier is refused with an error that names the identifier and
not the value; a scan of the logs of the end-to-end run finds no
credential; `apps/api` and `apps/worker` each refuse the placeholder
in production; nothing in `apps/api` imports the decrypting function.

## Pros and Cons of the Options

### AES-256-GCM with a key from the environment

- Good, because it is self-contained and authenticated.
- Bad, because the key sits in the environment of two processes.

### A cloud key manager

- Good, because the key never reaches the process and its use is
  logged.
- Bad, because it is an account and a cost, and the project could not
  run without it. It is the right choice for a deployment with paying
  customers; the stored string's version leaves room for it.

### Encryption inside PostgreSQL

- Good, because no application code.
- Bad, because the key travels to the database in every statement and
  can reach its logs, which is what NFR-S5 is there to prevent.

## More Information

- NFR-S5; US-D6, 3; decisions row 65; the data model's
  `channel_accounts.credentials_encrypted`.
- The webhook's signing secret is a different question (#220), for M4
  unit U9's design note.
