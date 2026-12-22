// The operator's command-line program:
//   node --env-file-if-exists=.env apps/ops/src/main.ts tenant list --as <name>
// It connects as the cross-tenant role, whose address is given only to the
// processes that need it. The two `profile` commands, `tenant list` and
// `channel connect` also connect as the application role, inside the one
// tenant they name: the cross-tenant role may not read or write a
// tenant's profile, nor store its channel credentials.
//
// Exit status: 0 done; 1 failed; 2 written wrongly; 3 done, but the second
// row of the record could not be written.

import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { checkCredentials } from "@polyglot-sales-agent/channel-whatsapp";
import { errorCode, PROFILE_FILE_MAX_BYTES } from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CROSS_ROLE,
  closeDatabase,
  type Database,
  databaseReady,
  openDatabase,
} from "@polyglot-sales-agent/db";
import {
  connectingFrom,
  type Prepared,
  prepare,
  RecordIncomplete,
  USAGE,
  UsageError,
} from "./commands.ts";

/**
 * Reads a file named on the command line, or standard input for `-`.
 * Never more than one byte past the most a file may be: a file's size is
 * asked first, and what has no size to ask (a pipe, a device) is read
 * only that far (#324, G15).
 */
function readFile(path: string): Uint8Array {
  const tooLarge = () => new UsageError(`--file is larger than ${PROFILE_FILE_MAX_BYTES} bytes`);
  const descriptor = path === "-" ? 0 : openSync(path, "r");
  try {
    const stats = fstatSync(descriptor);
    if (stats.isFile() && stats.size > PROFILE_FILE_MAX_BYTES) {
      throw tooLarge();
    }
    const bytes = Buffer.alloc(PROFILE_FILE_MAX_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      let read: number;
      try {
        read = readSync(descriptor, bytes, length, bytes.length - length, null);
      } catch (error) {
        // A pipe closed at once on Windows reads as this, and means the end.
        if ((error as NodeJS.ErrnoException).code === "EOF") {
          break;
        }
        throw error;
      }
      if (read === 0) {
        break;
      }
      length += read;
    }
    if (length > PROFILE_FILE_MAX_BYTES) {
      throw tooLarge();
    }
    return bytes.subarray(0, length);
  } finally {
    if (descriptor !== 0) {
      closeSync(descriptor);
    }
  }
}

const argv = process.argv.slice(2);
if (argv.length === 0 || argv.includes("--help")) {
  console.log(USAGE);
  process.exit(argv.length === 0 ? 2 : 0);
}
// Checked in full before any connection is made.
let command: Prepared;
try {
  command = prepare(argv, readFile);
} catch (error) {
  console.error(
    error instanceof UsageError
      ? `ops: ${error.message}\n\n${USAGE}`
      : "ops: could not read the command",
  );
  process.exit(2);
}
const url = process.env["PSA_DB_CROSS_URL"];
if (url === undefined || url.trim() === "") {
  console.error("ops: PSA_DB_CROSS_URL is not set");
  process.exit(1);
}
const cross = openDatabase(CROSS_ROLE, url.trim(), { max: 2 });
let opened: Database | undefined;
/** Opened only by a command that asks for it. */
const app = (): Database => {
  const appUrl = process.env["PSA_DB_APP_URL"];
  if (appUrl === undefined || appUrl.trim() === "") {
    throw new Error("ops: PSA_DB_APP_URL is not set, and this command needs it");
  }
  opened ??= openDatabase(APP_ROLE, appUrl.trim(), { max: 2 });
  return opened;
};
// What `channel connect` needs beside the database, read only when that command asks.
const connecting = connectingFrom(
  process.env,
  (options, from) => checkCredentials(options, from),
  (line) => console.error(line),
);
let status = 0;
try {
  if (!(await databaseReady(cross))) {
    throw new Error(`ops: PSA_DB_CROSS_URL does not reach the database as ${CROSS_ROLE}`);
  }
  await command(cross, { out: (line) => console.log(line) }, app, connecting);
} catch (error) {
  // The message only when it is this program's own: a database error can carry a value.
  const message =
    error instanceof Error && error.message.startsWith("ops: ") ? error.message : undefined;
  // The code in the fixed shape the record keeps, never whatever an error carries.
  console.error(message ?? `ops: the command failed (${errorCode(error)})`);
  status = error instanceof RecordIncomplete ? 3 : 1;
} finally {
  await closeDatabase(cross);
  if (opened !== undefined) {
    await closeDatabase(opened);
  }
}
process.exit(status);
