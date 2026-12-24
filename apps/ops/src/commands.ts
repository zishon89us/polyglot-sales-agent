// The operator's commands (ADR 0011). Each writes two rows to the
// operator's record: one before it acts, one with how it ended.
//
// What a command prints holds nothing of any customer: no message text,
// no phone number, no contact's name. What it records holds no name at
// all, the tenant's included: a row it made is recorded by its identifier.
//
// A command is checked in full by `prepare` before a connection is made,
// so one that is written wrongly is refused with nothing recorded or done.

import { createHash } from "node:crypto";
import { CHECK_REFUSED, type CredentialCheck, type SendFrom } from "@polyglot-sales-agent/channel";
import {
  CHANNEL_IDENTIFIER,
  CHANNEL_TOKEN,
  canonicalTimeZone,
  contactLike,
  type Environment,
  errorCode,
  isStaffAddress,
  PROFILE_BUDGET,
  priceText,
  productionProblems,
  profileSize,
  readEnvironment,
  readProfileFile,
} from "@polyglot-sales-agent/core";
import {
  answering,
  CREDENTIAL_KEYS_SETTING,
  type CredentialKeys,
  type Database,
  type InviteOwnerResult,
  inviteOwnerAsOperator,
  loadBusinessProfile,
  readCredentialKeys,
  readTenantSetup,
  replaceProfile,
  storeCredentials,
} from "@polyglot-sales-agent/db";
import {
  createTenant,
  holdDegraded,
  listDeadJobs,
  listTenants,
  readOperatorLog,
  recorded,
  retryDeadJob,
} from "@polyglot-sales-agent/db/operator";

/** The packs a tenant can be created on (data model, `tenants.pack`). */
export const PACKS = ["booking", "faq-only"] as const;

/**
 * The channels a number can be connected on: those the worker can send on.
 * The data model's other value, `mock`, is the in-memory channel of the
 * tests; a number connected on it would receive and never be answered.
 */
export const CHANNELS = ["whatsapp"] as const;

/** The most rows `log show` reads at once. */
export const LOG_LIMIT_MAX = 1_000;

/** A fault in how the command was written. Its message is for the operator and holds no value they typed. */
export class UsageError extends Error {
  readonly code = "usage";
}

/**
 * The command did what it was asked and printed its result, but the second
 * row of its record could not be written. Not a reason to run it again.
 */
export class RecordIncomplete extends Error {
  readonly code = "record-incomplete";
}

/**
 * An owner was not invited, and why, in words for the operator that hold
 * no value they typed. Its code is what the command's record keeps.
 */
export class NotInvited extends Error {
  readonly code: string;
  constructor(kind: Exclude<InviteOwnerResult["kind"], "invited">, lead: string) {
    super(`ops: ${lead}${NOT_INVITED[kind]}`);
    this.code = `owner-${kind}`;
  }
}

/**
 * `tenant create` made the tenant and then could not invite its owner,
 * for any reason. The message names the tenant, so that the operator
 * does not create it a second time, and the record keeps it as the
 * command's subject.
 */
export class TenantWithoutOwner extends Error {
  readonly code: string;
  readonly subjectId: string;
  constructor(tenantId: string, cause: unknown) {
    const code = cause instanceof NotInvited ? cause.code : errorCode(cause);
    const why =
      cause instanceof NotInvited
        ? cause.message.replace("ops: the owner was not invited: ", "")
        : `the invitation failed (${code})`;
    super(
      `ops: the tenant was created (${tenantId}), but its owner was not invited: ${why}. Do not create the tenant again: invite an owner to it with ops owner invite`,
    );
    this.code = code;
    this.subjectId = tenantId;
  }
}

const NOT_INVITED: Readonly<Record<Exclude<InviteOwnerResult["kind"], "invited">, string>> = {
  "has-account": "that address has an account in this tenant already; they can sign in",
  "not-an-owner": "that address is a user of this tenant who is not an owner",
  "address-taken": "that address is a user of another tenant; an address signs in to one tenant",
  "no-tenant": "there is no such tenant",
};

const OWNER_EMAIL =
  "--owner-email is an email address in lower case: letters, digits, dots, hyphens, underscores and plus signs before the @, a host name after it";

export const USAGE = `ops: the operator's commands. Each needs --as <your name>.

  ops tenant create --name <name> --pack <${PACKS.join("|")}> --time-zone <zone> --language <tag>
                    [--owner-email <address>] --as <name>
  ops owner invite --tenant <tenant id> --owner-email <address> --as <name>
  ops tenant list --as <name>
  ops channel connect --tenant <tenant id> --channel <${CHANNELS.join("|")}> --number-id <the channel's id of the number>
                      --business-account-id <the channel's id of the business account>
                      --token-env <the name of the variable that holds the access token> --as <name>
  ops jobs list-dead --as <name>
  ops jobs retry <job id> --as <name>
  ops log show [--limit <1 to ${LOG_LIMIT_MAX}>] --as <name>
  ops profile load --tenant <tenant id> --file <path, or - for standard input> --as <name>
  ops profile show --tenant <tenant id> --as <name>
  ops service degraded <on|off> --as <name>

--as        your name: letters without accents, digits, spaces, dots, hyphens
            and underscores, at most 64. It is a claim, not proof.
--time-zone a named IANA zone, such as Asia/Riyadh. Zones written with a
            plus sign, such as Etc/GMT+5, are not taken.
--owner-email
            the address of the business's owner, in lower case. They are sent
            a link, good once and for 7 days, to choose a password with. The
            address is not recorded. The link is made and sent by the worker,
            a moment later; this command does not see it.
owner invite
            invites an owner to a tenant that exists, or sends a new link to
            one who has not used theirs: the earlier link stops working.
            With --owner-email, these commands also need PSA_DB_APP_URL.
tenant list
            shows every tenant and whether it is answering; if it is not,
            what it lacks: a setting, "channel" for a tenant with no
            number connected, or "channel-credentials" for one whose
            credentials the channel has not accepted or has since refused.
            It also needs PSA_DB_APP_URL.
channel connect
            connects a receiving number to a tenant with the credentials the
            assistant sends with, so that messages to it reach that tenant
            and are answered. --number-id is the channel's identifier for
            the number, digits only, not the phone number itself. The access
            token is never written on the command line: --token-env names
            the environment variable that holds it. The credentials are
            checked with the channel first; if it rejects them, cannot be
            asked, or another tenant holds the number, nothing is stored.
            Run again for the same tenant, it replaces the number and the
            credentials, and says so if the number changed: messages to the
            number the tenant had then reach nobody. It also needs PSA_DB_APP_URL, PSA_CREDENTIAL_KEYS
            (the same list the API and the worker have), PSA_WHATSAPP_BASE_URL
            and PSA_WHATSAPP_API_VERSION.
profile load
            makes the tenant's services, policies and settings what the JSON
            file says. The file is the whole profile: a service or a policy
            it does not name is deleted, and both lists must be written. Nothing is changed if any part of it is refused. The
            file is not recorded, only its SHA-256. It holds a business's
            contact details: do not commit it.
profile show
            prints what the assistant is given about the business, and every
            link, address and long number in it, which the assistant may send.
            These two commands also need PSA_DB_APP_URL.
service degraded
            on: puts the whole service into degraded mode and holds it there,
            for every tenant. No model is called: a customer who writes gets
            the fallback text, and every session that waits is handed over
            after 15 minutes. Until staff can answer handovers (M4), nobody
            is told of one: those customers get no answer. A healthy provider
            does not end it.
            off: releases the hold. The service stays degraded until the next
            health check succeeds; the worker makes one every 30 seconds.
jobs retry  queues the job again with its retries restored. A job that sends
            messages will not send those that have waited over 15 minutes:
            they are marked as expired.

Every command is recorded in operator_log, before it acts and after.`;

export interface Output {
  readonly out: (line: string) => void;
}

interface Parsed {
  readonly words: readonly string[];
  readonly options: Readonly<Record<string, string>>;
}

/** Splits arguments into words and `--name value` options. Nothing is guessed: an option without a value, or given twice, is a fault. */
export function parse(argv: readonly string[]): Parsed {
  const words: string[] = [];
  const options: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] as string;
    if (!argument.startsWith("--")) {
      words.push(argument);
      continue;
    }
    const name = argument.slice(2);
    const value = argv[index + 1];
    if (!/^[a-z][a-z-]*$/.test(name)) {
      throw new UsageError("an option is not written as --name");
    }
    if (value === undefined || value.startsWith("--")) {
      throw new UsageError(`--${name} needs a value`);
    }
    if (Object.hasOwn(options, name)) {
      throw new UsageError(`--${name} is given twice`);
    }
    options[name] = value;
    index += 1;
  }
  return { words, options };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OPERATOR_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/;
// A language tag: a language, then optionally a script and a region.
const LANGUAGE = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$/;
// Control and format characters, unassigned and private-use ones, and the line and paragraph
// separators: nothing a name is written with.
const UNPRINTABLE = /[\p{C}\p{Zl}\p{Zp}]/u;

/** The zone's name as the platform writes it: the one rule, the API's too (M4 unit U8, S3). */
const timeZone = canonicalTimeZone;

/** A name for the screen: in quotes, with every character that could move the cursor or reorder the line written as a code. */
export function shown(name: string): string {
  return JSON.stringify(name).replace(
    /[\p{C}\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

function only(parsed: Parsed, allowed: readonly string[], words: number): void {
  for (const name of Object.keys(parsed.options)) {
    if (!allowed.includes(name)) {
      throw new UsageError(`--${name} is not an option of this command`);
    }
  }
  if (parsed.words.length !== words) {
    throw new UsageError("the command has too many or too few words");
  }
}

function need(parsed: Parsed, name: string): string {
  const value = parsed.options[name];
  if (value === undefined || value.trim() === "") {
    throw new UsageError(`--${name} is needed`);
  }
  return value.trim();
}

/**
 * The application role's handle, for the commands that work inside one
 * tenant's scope. Asked for only by those: the others never open it.
 */
export type AppHandle = () => Database;

/** Reads a file named on the command line; `-` is standard input. Throws if it cannot. */
export type FileReader = (path: string) => Uint8Array;

/**
 * What `channel connect` needs beside the database: the keys, the token
 * the named variable holds, and the channel's check. Asked for only by
 * that command. It throws, in a sentence that starts "ops: " and holds
 * no value, when a setting is missing or wrong.
 */
export interface Connecting {
  readonly keys: CredentialKeys;
  /** Never printed, recorded or put in an error. */
  readonly token: string;
  check(from: SendFrom): Promise<CredentialCheck>;
}
export type ConnectingHandle = (tokenVariable: string) => Connecting;

/**
 * What `channel connect` needs, from the process's settings (design note
 * m4-u9, D6 and K3). Every sentence names a setting and never shows a
 * value: the token's variable is named, what it holds is not. `say`
 * takes the one line that names the key ids held, never a secret.
 */
export function connectingFrom(
  env: Readonly<Record<string, string | undefined>>,
  check: (
    options: { readonly baseUrl: string; readonly apiVersion: string },
    from: SendFrom,
  ) => Promise<CredentialCheck>,
  say: (line: string) => void,
): ConnectingHandle {
  return (tokenVariable) => {
    let keys: CredentialKeys;
    let environment: Environment;
    try {
      keys = readCredentialKeys(env);
      environment = readEnvironment(env);
    } catch (error) {
      // Both are this product's own sentences: a setting's name and what is wrong with it.
      throw new Error(`ops: ${(error as Error).message}`);
    }
    const baseUrl = (env["PSA_WHATSAPP_BASE_URL"] ?? "").trim();
    const apiVersion = (env["PSA_WHATSAPP_API_VERSION"] ?? "").trim();
    if (baseUrl === "" || apiVersion === "") {
      throw new Error(
        "ops: PSA_WHATSAPP_BASE_URL and PSA_WHATSAPP_API_VERSION must be set: the credentials are checked with the channel",
      );
    }
    // As the API and the worker: in production a placeholder key has no place,
    // and the token goes to the channel's own address and to no stand-in.
    const refused = productionProblems(environment, {
      whatsappBaseUrl: baseUrl,
      secrets: { [CREDENTIAL_KEYS_SETTING]: env[CREDENTIAL_KEYS_SETTING] ?? "" },
    });
    if (refused.length > 0) {
      throw new Error(`ops: will not store credentials in production: ${refused.join("; ")}`);
    }
    const token = env[tokenVariable];
    if (token === undefined || !CHANNEL_TOKEN.test(token)) {
      throw new Error(
        // The name is not repeated: a token written where the name belongs must not be printed.
        "ops: the variable named by --token-env is not set, or does not hold an access token: 20 to 4096 characters of printable ASCII without spaces",
      );
    }
    // As written in the setting: this line is the operator's own terminal, not the log.
    say(`ops: credential keys held: ${keys.ids.join(", ")}`);
    return { keys, token, check: (from) => check({ baseUrl, apiVersion }, from) };
  };
}

/** Settings of this product that hold a secret: never to be named as the variable of a channel token. */
const OWN_SECRET =
  /^PSA_(DB_.*|CREDENTIAL_KEYS|WHATSAPP_APP_SECRET|WHATSAPP_VERIFY_TOKEN|SMTP_PASSWORD|PROMPT_CANARY)$/;

/** A command that has been checked and is ready to run. */
export type Prepared = (
  cross: Database,
  output: Output,
  app: AppHandle,
  connecting?: ConnectingHandle,
) => Promise<void>;

/**
 * Checks a command in full, without a database, and returns it ready to
 * run. Throws `UsageError` for one that is written wrongly.
 *
 * The returned function throws whatever the action threw, after its failure
 * is recorded; and `RecordIncomplete`, after printing the result, if the
 * action was done and its second row could not be written.
 */
export function prepare(argv: readonly string[], readFile: FileReader): Prepared {
  const parsed = parse(argv);
  const command = `${parsed.words[0] ?? ""} ${parsed.words[1] ?? ""}`.trim();
  const operatorName = need(parsed, "as");
  if (!OPERATOR_NAME.test(operatorName)) {
    throw new UsageError(
      "--as takes a name of letters without accents, digits, spaces, dots, hyphens and underscores, at most 64",
    );
  }

  /** Runs the action with its record, prints with `print`, and says so if the record is left incomplete. */
  const ready =
    <T>(
      args: Readonly<Record<string, string>>,
      action: (cross: Database, app: AppHandle) => Promise<{ value: T; subjectId?: string }>,
      print: (value: T, output: Output) => void,
      /** The command also works as the application role: asked for before its first row is written. */
      needsApp = false,
      /** Whatever else must be there before the first row is written: it throws if it is not. */
      before?: (connecting: ConnectingHandle | undefined) => void,
    ): Prepared =>
    async (cross, output, app, connecting) => {
      if (needsApp) {
        // Throws if that role's address is not set: before the record's first
        // row, so that a command that could never run leaves no record of a try (#324, G16).
        app();
      }
      before?.(connecting);
      let incomplete = false;
      const value = await recorded(
        cross,
        { command, operatorName, arguments: args },
        () => action(cross, app),
        () => {
          incomplete = true;
        },
      );
      print(value, output);
      if (incomplete) {
        throw new RecordIncomplete(
          "ops: the command was done, but its second row could not be recorded; do not run it again",
        );
      }
    };

  if (command === "tenant create") {
    only(parsed, ["as", "name", "pack", "time-zone", "language", "owner-email"], 2);
    const ownerEmail = parsed.options["owner-email"];
    if (ownerEmail !== undefined && !isStaffAddress(ownerEmail)) {
      throw new UsageError(OWNER_EMAIL);
    }
    const name = need(parsed, "name");
    const pack = need(parsed, "pack");
    const zone = timeZone(need(parsed, "time-zone"));
    const defaultLanguage = need(parsed, "language");
    if ([...name].length > 100) {
      throw new UsageError("--name is at most 100 characters");
    }
    if (UNPRINTABLE.test(name)) {
      throw new UsageError("--name has a character that cannot be printed");
    }
    if (!(PACKS as readonly string[]).includes(pack)) {
      throw new UsageError(`--pack is one of: ${PACKS.join(", ")}`);
    }
    if (zone === undefined) {
      throw new UsageError(
        "--time-zone is a named IANA time zone, such as Asia/Riyadh, without a plus sign",
      );
    }
    if (!LANGUAGE.test(defaultLanguage)) {
      throw new UsageError("--language is a language tag, such as ar or en-GB");
    }
    // The tenant's name is not recorded: it can be a person's. The row is, by its identifier.
    // Nor the owner's address: only that one was given.
    return ready(
      {
        pack,
        timeZone: zone,
        language: defaultLanguage,
        ...(ownerEmail === undefined ? {} : { owner: "invited" }),
      },
      async (cross, app) => {
        const id = await createTenant(cross, { name, pack, timeZone: zone, defaultLanguage });
        if (ownerEmail !== undefined) {
          // A second transaction, as the other role: the tenant stays if
          // this is refused or fails, and the operator is told its identifier.
          try {
            const invited = await inviteOwnerAsOperator(cross, app(), id, ownerEmail);
            if (invited.kind !== "invited") {
              throw new NotInvited(invited.kind, "the owner was not invited: ");
            }
          } catch (error) {
            throw new TenantWithoutOwner(id, error);
          }
        }
        return { value: id, subjectId: id };
      },
      (id, output) => {
        output.out(`tenant created: ${id}`);
        if (ownerEmail !== undefined) {
          output.out("owner invited: the worker sends the link");
        }
      },
      ownerEmail !== undefined,
    );
  }

  if (command === "owner invite") {
    only(parsed, ["as", "tenant", "owner-email"], 2);
    const tenantId = need(parsed, "tenant");
    if (!UUID.test(tenantId)) {
      throw new UsageError("--tenant is a tenant's identifier");
    }
    const ownerEmail = need(parsed, "owner-email");
    if (!isStaffAddress(ownerEmail)) {
      throw new UsageError(OWNER_EMAIL);
    }
    return ready(
      { tenant: tenantId },
      async (cross, app) => {
        const invited = await inviteOwnerAsOperator(cross, app(), tenantId, ownerEmail);
        if (invited.kind !== "invited") {
          throw new NotInvited(invited.kind, "the owner was not invited: ");
        }
        return { value: invited.again, subjectId: tenantId };
      },
      (again, output) =>
        output.out(
          again
            ? "owner invited again: the worker sends a new link, and the earlier one no longer works"
            : "owner invited: the worker sends the link",
        ),
      true,
    );
  }

  if (command === "tenant list") {
    only(parsed, ["as"], 2);
    return ready(
      {},
      async (cross, app) => {
        // What each still lacks to answer is read as the application role,
        // tenant by tenant: the cross-tenant role cannot read a setting.
        const tenants = [];
        for (const tenant of await listTenants(cross)) {
          // One tenant that cannot be read does not hide the others: the list is
          // how an operator finds the identifier every other command asks for.
          const missing = await readTenantSetup(app(), tenant.id).then(
            (setup) => setup.missing,
            () => undefined,
          );
          tenants.push({ ...tenant, missing });
        }
        return { value: tenants };
      },
      (tenants, output) => {
        output.out(`${tenants.length} tenant${tenants.length === 1 ? "" : "s"}`);
        for (const tenant of tenants) {
          output.out(
            [
              tenant.id,
              tenant.createdAt.toISOString(),
              tenant.pack,
              tenant.timeZone,
              tenant.defaultLanguage,
              tenant.missing === undefined
                ? "state-unknown"
                : tenant.missing.length === 0
                  ? "answering"
                  : `not-answering(${tenant.missing.join(",")})`,
              shown(tenant.name),
            ].join("  "),
          );
        }
      },
      true,
    );
  }

  if (command === "channel connect") {
    only(parsed, ["as", "tenant", "channel", "number-id", "business-account-id", "token-env"], 2);
    const tenantId = need(parsed, "tenant");
    const channel = need(parsed, "channel");
    const receivingNumberId = need(parsed, "number-id");
    if (!UUID.test(tenantId)) {
      throw new UsageError("--tenant is a tenant's identifier, as tenant list shows it");
    }
    if (!(CHANNELS as readonly string[]).includes(channel)) {
      throw new UsageError(`--channel is one of: ${CHANNELS.join(", ")}`);
    }
    // The channel's own identifier of the number: digits, and never written with a plus sign.
    if (!/^[0-9]{5,20}$/.test(receivingNumberId)) {
      throw new UsageError("--number-id is the channel's identifier of the number: 5 to 20 digits");
    }
    // Without credentials a number would receive and never be answered (design note m4-u9, D6).
    const businessAccountId = need(parsed, "business-account-id");
    const tokenVariable = need(parsed, "token-env");
    if (!CHANNEL_IDENTIFIER.test(businessAccountId)) {
      throw new UsageError(
        "--business-account-id is the channel's identifier of the business account: 5 to 20 digits",
      );
    }
    // A name, so that a token written here by mistake is refused and never recorded.
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(tokenVariable)) {
      throw new UsageError(
        "--token-env is the name of an environment variable: capital letters, digits and underscores, at most 64. The token itself is never written on the command line",
      );
    }
    // One of the product's own secrets would be sent to the channel as if it were the token.
    if (OWN_SECRET.test(tokenVariable)) {
      throw new UsageError(
        "--token-env names one of this product's own settings, which holds another secret",
      );
    }
    let held: Connecting | undefined;
    const refusal = (code: string, text: string): Error =>
      Object.assign(new Error(`ops: ${text}; nothing was stored`), { code });
    return ready(
      // The variable's name, never what it holds.
      { tenantId, channel, receivingNumberId, businessAccountId, tokenVariable },
      async (_cross, app) => {
        const { keys, token, check } = held as Connecting;
        const checked = await check({ receivingNumberId, accessToken: token });
        if (
          checked.result !== "ok" &&
          (checked.result === "rejected" || checked.code === CHECK_REFUSED)
        ) {
          throw refusal("credentials-rejected", "the channel rejected these credentials");
        }
        if (checked.result !== "ok") {
          throw refusal("channel-unavailable", "the channel could not be asked");
        }
        const stored = await storeCredentials(app(), keys, tenantId, undefined, {
          channel,
          receivingNumberId,
          businessAccountId,
          token,
        });
        if (stored.kind === "number-held") {
          throw refusal("number-held", "another tenant holds this number");
        }
        if (stored.kind === "no-tenant") {
          throw refusal("no-tenant", "there is no such tenant");
        }
        return { value: stored, subjectId: stored.accountId };
      },
      (stored, output) => {
        output.out(`channel connected and verified: ${stored.accountId}`);
        if (stored.numberChanged) {
          // Said, because messages to the number the tenant had now reach nobody.
          output.out("the tenant had another number: it was replaced by this one");
        }
      },
      true,
      (connecting) => {
        if (connecting === undefined) {
          throw new Error(
            "ops: this command cannot be run here: the channel's settings were not given",
          );
        }
        held = connecting(tokenVariable);
      },
    );
  }

  if (command === "jobs list-dead") {
    only(parsed, ["as"], 2);
    return ready(
      {},
      async (cross) => ({ value: await listDeadJobs(cross) }),
      (jobs, output) => {
        output.out(
          `${jobs.length} dead job${jobs.length === 1 ? "" : "s"} (the oldest 100 at most)`,
        );
        for (const job of jobs) {
          output.out(
            [
              job.id,
              job.createdAt.toISOString(),
              job.type,
              `tenant ${job.tenantId ?? "-"}`,
              `runs ${job.attempts}`,
              job.lastError ?? "-",
            ].join("  "),
          );
        }
      },
    );
  }

  if (command === "jobs retry") {
    only(parsed, ["as"], 3);
    const jobId = parsed.words[2] as string;
    if (!UUID.test(jobId)) {
      throw new UsageError("the job's identifier is not one");
    }
    return ready(
      { jobId },
      async (cross) => {
        const type = await retryDeadJob(cross, jobId).catch((error: unknown) => {
          if (errorCode(error) === "23505") {
            // The health check's job: only one may be queued or running.
            throw Object.assign(
              new Error(
                "ops: a job of that type is already queued or running, and only one may be",
              ),
              { code: "already-queued" },
            );
          }
          throw error;
        });
        if (type === undefined) {
          throw Object.assign(new Error("ops: there is no dead job with that identifier"), {
            code: "no-dead-job",
          });
        }
        return { value: type, subjectId: jobId };
      },
      (type, output) => output.out(`job queued again: ${jobId} (${type})`),
    );
  }

  if (command === "service degraded") {
    only(parsed, ["as"], 3);
    const to = parsed.words[2];
    if (to !== "on" && to !== "off") {
      throw new UsageError("service degraded takes on or off");
    }
    return ready(
      { to },
      async (cross) => ({ value: await holdDegraded(cross, to === "on") }),
      (result, output) => {
        if (to === "on") {
          output.out(
            result.wasHeld && result.was === "degraded"
              ? "degraded mode was already held: nothing changed"
              : result.was === "degraded"
                ? "degraded mode is now held: the service was degraded already, and a healthy provider no longer ends it"
                : "degraded mode is on and held, for every tenant",
          );
          output.out(
            "no model is called; every session that waits is handed over after 15 minutes",
          );
          output.out("nobody is told of a handover yet (M4): those customers get no answer");
          output.out("to release it: ops service degraded off");
        } else if (!result.wasHeld) {
          output.out(
            result.was === "degraded"
              ? "degraded mode was not held: nothing changed. The service is degraded, and stays so until a health check succeeds (the worker makes one every 30 seconds)"
              : "degraded mode was not held: nothing changed. The service is normal",
          );
        } else {
          output.out(
            "the hold is released; the service stays degraded until a health check succeeds (the worker makes one every 30 seconds)",
          );
        }
      },
    );
  }

  if (command === "log show") {
    only(parsed, ["as", "limit"], 2);
    const limitText = parsed.options["limit"] ?? "50";
    const limit = /^[1-9][0-9]{0,3}$/.test(limitText) ? Number(limitText) : 0;
    if (limit < 1 || limit > LOG_LIMIT_MAX) {
      throw new UsageError(`--limit is a whole number from 1 to ${LOG_LIMIT_MAX}`);
    }
    return ready(
      { limit: String(limit) },
      async (cross) => ({ value: await readOperatorLog(cross, limit) }),
      (rows, output) => {
        output.out(`the newest ${rows.length} rows of the record`);
        for (const row of rows) {
          output.out(
            [
              row.at.toISOString(),
              row.invocationId,
              row.phase,
              shown(row.command),
              `as ${shown(row.operatorName)}`,
              JSON.stringify(row.arguments),
              row.outcome ?? "-",
              row.subjectId ?? "-",
            ].join("  "),
          );
        }
      },
    );
  }

  if (command === "profile load") {
    only(parsed, ["as", "tenant", "file"], 2);
    const tenantId = need(parsed, "tenant");
    if (!UUID.test(tenantId)) {
      throw new UsageError("--tenant is a tenant's identifier");
    }
    let bytes: Uint8Array;
    try {
      bytes = readFile(need(parsed, "file"));
    } catch (error) {
      if (error instanceof UsageError) {
        throw error;
      }
      throw new UsageError("--file could not be read");
    }
    // Every rule of the file is checked here, before any connection is made.
    const read = readProfileFile(bytes);
    if (!read.ok) {
      throw new UsageError(
        `the profile file is refused, and nothing was changed:\n${read.problems.map((problem: string) => `  - ${problem}`).join("\n")}`,
      );
    }
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    // Never the file's name or anything in it: a path can hold a person's name.
    return ready(
      {
        tenant: tenantId,
        sha256,
        services: String(read.profile.services.length),
        policies: String(read.profile.policies.length),
      },
      async (_cross, app) => ({
        value: await replaceProfile(app(), tenantId, read.profile, { sha256, operatorName }),
        subjectId: tenantId,
      }),
      (change, output) => {
        const counts = (kind: { added: number; changed: number; removed: number }) =>
          `${kind.added} added, ${kind.changed} changed, ${kind.removed} removed`;
        output.out(`profile loaded for ${tenantId}`);
        output.out(`services: ${counts(change.services)}`);
        output.out(`policies: ${counts(change.policies)}`);
        output.out(`size: ${read.size} of ${PROFILE_BUDGET} characters`);
      },
      true,
    );
  }

  if (command === "profile show") {
    only(parsed, ["as", "tenant"], 2);
    const tenantId = need(parsed, "tenant");
    if (!UUID.test(tenantId)) {
      throw new UsageError("--tenant is a tenant's identifier");
    }
    return ready(
      { tenant: tenantId },
      async (_cross, app) => ({
        value: {
          profile: await loadBusinessProfile(app(), tenantId),
          answering: await answering(app(), tenantId),
        },
        subjectId: tenantId,
      }),
      ({ profile, answering: state }, output) => {
        // The business's own words go to the screen as every name does: in
        // quotes, with any character that could move the cursor written as a code.
        output.out(`business: ${shown(profile.name)}  ${profile.timeZone}`);
        output.out(
          `currency: ${profile.currency === null ? "not set" : `${profile.currency.code}, ${profile.currency.decimals} decimals`}`,
        );
        output.out(
          `support contact: ${profile.supportContact === null ? "not set" : shown(profile.supportContact)}`,
        );
        output.out(
          `${profile.services.length} active service${profile.services.length === 1 ? "" : "s"}`,
        );
        for (const service of profile.services) {
          const price =
            profile.currency === null
              ? `${service.priceMinor} (no currency)`
              : priceText(service.priceMinor, profile.currency);
          output.out(
            `  ${service.id}  ${price}  ${shown(service.name)}  ${shown(service.description)}`,
          );
        }
        output.out(
          `${profile.policies.length} polic${profile.policies.length === 1 ? "y" : "ies"}`,
        );
        for (const policy of profile.policies) {
          output.out(`  ${policy.id}  ${shown(policy.title)}  ${shown(policy.body)}`);
        }
        if (profile.openingHours === null) {
          output.out("opening hours: not set");
        } else {
          output.out("opening hours, weekday 1 is Monday:");
          for (const day of profile.openingHours) {
            const periods = day.periods.map((period) => `${period.opens}-${period.closes}`);
            output.out(`  ${day.weekday}  ${periods.length === 0 ? "closed" : periods.join(", ")}`);
          }
        }
        output.out(`size: ${profileSize(profile)} of ${PROFILE_BUDGET} characters`);
        const found = contactLike(profile);
        output.out(
          `${found.length} link${found.length === 1 ? "" : "s"}, address${found.length === 1 ? "" : "es"} or long number${found.length === 1 ? "" : "s"} in the texts, which the assistant may send:`,
        );
        for (const item of found) {
          output.out(`  ${shown(item)}`);
        }
        output.out(
          state.settingsMissing.length === 0
            ? "settings to answer: complete"
            : `settings to answer: missing ${state.settingsMissing.join(", ")}`,
        );
        output.out(
          `channel: ${
            !state.channelConnected
              ? "not connected"
              : state.credentialsVerified
                ? "connected, credentials verified"
                : "connected, credentials not verified: not answering"
          }`,
        );
      },
      true,
    );
  }

  throw new UsageError("there is no such command");
}

/** Checks and runs one command. */
export async function run(
  cross: Database,
  argv: readonly string[],
  output: Output,
  app: AppHandle,
  readFile: FileReader,
  connecting?: ConnectingHandle,
): Promise<void> {
  await prepare(argv, readFile)(cross, output, app, connecting);
}
