---
status: "proposed by the agent; accepted when the maintainer merges it"
date: 2026-12-08
decision-makers: "the maintainer, on the agent's proposal (decisions row 63)"
---

# Email leaves through one interface, by a job, as plain text

## Context and Problem Statement

From M4 the product sends email: an invitation, a password reset, the
notice that customers wait for a person, the urgent notice of an
emergency, the notice that a tenant has stopped answering, and the
operator's alerts. Until now a notice was a row and a log line
(decisions row 30), and no component was named for email (Gate 2
finding S9, #178). What sends it, from where, and what happens when it
fails (#230)?

## Decision Drivers

- Version 1.0 runs from a fresh clone with no outside account (NFR-M4).
- A request must not wait for a mail server, and must not answer
  differently because one is slow (ADR 0008: equal answers for a known
  and an unknown address).
- An invitation or a reset link is a credential while it is valid.
- A staff member's address is personal data. NFR-V2 does not list it
  among what logs may not hold; this record keeps it out of them all
  the same.
- No real email is sent by a test or by CI.

## Considered Options

- An interface of this project's own, with a log writer and SMTP
- One provider's API, called directly
- Email sent from the request that causes it

## Decision Outcome

Chosen option: "an interface of this project's own, with a log writer
and SMTP". The maintainer agreed to the proposal on 2026-12-08 (row 63).

Specifics:

- **A package `packages/email`** owns the type `EmailSender`, with one
  operation: send one message, given a recipient, a subject and a plain
  text body, and answer accepted, refused for good, or failed for now.
  It imports nothing from the other packages.
- **Two adapters.** `log` writes the message to the worker's log, whole,
  so that a developer can follow an invitation link. `smtp` sends
  through a server named by the environment (host, port, user,
  password, sender address). **TLS is required and the server's
  certificate is verified;** a server that offers neither is refused,
  but for the loopback address in the adapter's own test.
- **`log` is refused in production,** by the guard that refuses the
  stand-in model and the stand-in channel (#165): it would write
  addresses and live links to a log. Outside production it is the
  default. Tests use an in-memory sender. The `smtp` adapter alone is
  tested against a small SMTP server started inside its own test, on
  the loopback address; no test sends anything off the machine.
- **Email is sent by the worker, from a job.** Whatever causes an email
  queues a job in the same transaction as its own change (ADR 0004).
  `apps/api` never calls the sender.
- **An invitation's or a reset's token is made by the job, not by the
  request.** Only a token's hash is ever stored, and a job's payload
  holds identifiers only, so the request cannot hand the token on. The
  request writes the invitation or reset with no token and queues a job
  that names it; the job makes the token, stores its hash on that row
  and sends the link. **Each attempt makes a new token and replaces the
  hash on that one row,** committed before the send. The hour or the
  seven days run from the moment a hash is stored. Three things follow:
  - **A job that finds its row used or expired does nothing.** So a job
    run again after its link was used cannot make a second live link.
  - A link from an attempt that is tried again is dead, **also when
    that email did arrive** and only its report was lost. If the later
    attempts then fail, the person holds a dead link and asks again.
  - Another request is another row. A second reset request does not
    end the first one's link (ADR 0008's amendment).
- **Three attempts,** with the queue's waits between them, as US-C14,
  3 asks of the staff notice; the same for every kind. After the third
  the failure is logged without the body, and:
  - a staff notice: the waiting list remains the record (US-C14, 3);
  - an invitation or a reset: the person asks again; an owner sees the
    invitation as not delivered (U10's note says how);
  - an operator's alert: the job is dead and shows in the operator's
    probe, as today.
- **Plain text only,** no HTML and no attachment. No customer's name,
  number or message text is ever in an email (threat T38; #221); the
  staff notice says how many wait and gives a link.
- **The sender address and the dashboard's public address** come from
  the environment. A link is built from the second and from nothing in
  a request (ADR 0008).
- **The SMTP library is `nodemailer`** (10.6.4, licence MIT-0, last
  published 2026-12-06, no dependencies of its own, Node 20 or later:
  read from the package registry on 2026-12-08). It is added, and
  checked again, in the pull request of M4 unit U3. Writing SMTP by
  hand was not considered further.

### Consequences

- Good, because the local stack needs no account and no network.
- Good, because a slow or absent mail server delays an email and
  nothing else.
- Good, because another way of sending is one more adapter.
- Bad, because an email is late by up to the queue's poll and its
  retries; the urgent notice of an emergency is still "at once" only as
  far as a job is.
- Bad, because outside production an invitation link is in a log.
  Whoever reads that log can accept the invitation; the stack is local
  and its data synthetic, and the guard keeps the adapter out of
  production.
- Bad, because nothing tells the product that a message it handed to
  the server was later bounced. A wrong address looks delivered.
- Neutral: an SMTP account for a live run is the maintainer's to open;
  none exists and none is needed before then.

### Confirmation

By the end of M4: a test for each kind of email through the in-memory
sender; the three attempts and what follows them; the worker refuses to
start in production with the `log` adapter; a scan of the end-to-end
run's logs finds no staff address when the in-memory sender is set;
the `smtp` adapter's own test, with TLS refused and accepted; no file outside `apps/worker` and `packages/email`
imports the sender.

## Pros and Cons of the Options

### An interface with a log writer and SMTP

- Good, because every provider speaks SMTP, so no provider is chosen.
- Bad, because SMTP gives no delivery report.

### One provider's API

- Good, because delivery and bounces are reported.
- Bad, because it needs an account to run at all, and ties the project
  to one provider.

### Sent from the request

- Good, because it is the least code.
- Bad, because the request waits for the server, fails with it, and
  takes longer for a known address than for an unknown one.

## More Information

- Decisions rows 30 and 63; findings #178, #221, #230, #282.
- The notices M3 queued and only logged are sent by this sender from M4
  unit U15; the operator's alerts from U3.

## Amendment, 2026-12-10: as built in M4 unit U3

What the build and its reviews found that the record above does not
say, or says too broadly.

- **"Three attempts" counts attempts that reached the server and failed
  for now.** An email the server refuses for good is not tried again:
  its job is dead at its first run. A run that fails before it reaches
  the sender is counted by the queue, which allows more runs than three.
- **An email is sent at least once, not exactly once.** If the server
  takes it and the worker stops before the job is marked done, it is
  sent again. For an alert that is harmless. An email whose second copy
  would do harm guards against it itself; the invitation does, by the
  rule above that a job which finds its row used does nothing.
- **An address is narrower than a mail server would take:** letters,
  digits and `._+-` before the @, a host name with a dot after it. The
  SMTP library reads a parenthesis, a comma or a colon as more than a
  part of one address, and a message went to another mailbox in the
  first review.
- **An operator's alerts are not limited.** One email for each job that
  stops for good and for each event that could not be read (an event is
  kept once for one body). A fault that stops fifty jobs is fifty
  emails. The notices to staff are limited in U15; nothing limits
  these. Recorded as an open point of #390.
- **The operator's address is a setting of the worker,**
  `PSA_OPERATOR_EMAIL`, and production refuses to start without it
  (NFR-R5). Outside production, without it, alerts are counted by the
  operator's probe as before.
- **The log writer's line is not a line of the service's log.** It is a
  whole message, which that log may not hold, written beside it by the
  worker's main file and by nothing else; a test holds the exact line.
- **The invitation, as built** (M4 unit U3, third part;
  `design/notes/m4-u3-owner-invitation.md`): the link is
  `<PSA_DASHBOARD_URL>/invitation#<token>`, the token after a `#` so
  that no server on the way logs it. `PSA_DASHBOARD_URL` is the one
  configured address of ADR 0008, a setting of the worker, and
  production refuses to start unless it is https. The lifetime starts
  again at each attempt. With the log writer the link is in the
  worker's output, which is why production refuses that writer.
- **In the "Confirmation" above,** "when the in-memory sender is set"
  cannot be done by a setting: the in-memory sender is a test's. The
  scan of the end-to-end run's logs, which is U19's, is made with the
  log writer and must find the staff address only in its lines.
