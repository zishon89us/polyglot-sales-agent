// The test harness's own promise: dropping a test database does not end
// a connection that is already on its way out.
//
// `pg.Pool.end()` is settled once the pool has let go of its clients, not
// once their connections are closed (read in pg-pool's `_pulseQueue`). A
// database dropped by force right after it ends those connections from
// the server's side, and the pool says so as an error nobody is listening
// for, which fails a whole run though every test passed. That is what one
// CI run looked like (57P01 while signin.test.ts was tearing down); that
// this was its cause is worked out from the library's code, not read from
// that run. The first test below makes the state certain rather than
// racing for it: with forty idle connections in a pool the race itself
// was met one run in three on the machine this was written on, and with
// twenty-four not at all.

import pg from "pg";
import { describe, expect, test } from "vitest";
import { APP_ROLE } from "../src/index.ts";
import { createTestDatabase, DROP_WAITS_MS } from "./harness.ts";

async function exists(url: string): Promise<boolean> {
  const name = new URL(url).pathname.slice(1);
  const target = new URL(url);
  // The role's own name is not a database; the server's first one always is.
  target.pathname = "/postgres";
  const client = new pg.Client({ connectionString: target.href });
  await client.connect();
  try {
    const found = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    return found.rowCount === 1;
  } finally {
    await client.end();
  }
}

describe("dropping a test database", () => {
  test("a connection that is on its way out when the drop comes is left to close by itself: the server does not end it", async () => {
    // What a pool's connections are just after `pool.end()` has settled, made certain: a
    // connection that closes a third of the wait after the drop was asked for.
    const database = await createTestDatabase({ migrate: false });
    const url = database.url(APP_ROLE);
    const leaving = new pg.Client({ connectionString: url });
    const errors: unknown[] = [];
    leaving.on("error", (error) => errors.push(error));
    await leaving.connect();
    const closes = DROP_WAITS_MS / 3;
    const closed = new Promise<void>((done) => {
      setTimeout(() => {
        void leaving.end().then(done, done);
      }, closes);
    });
    const before = Date.now();
    await database.drop();
    const took = Date.now() - before;
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 100));
    // Not ended from the server's side, which it would have been by a drop that did not wait.
    expect(errors).toEqual([]);
    // The drop waited for it, and no longer than it had to.
    expect(took).toBeGreaterThanOrEqual(closes - 20);
    expect(took).toBeLessThan(DROP_WAITS_MS);
    expect(await exists(url)).toBe(false);
  });

  test("with nothing connected a drop does not wait", async () => {
    const database = await createTestDatabase({ migrate: false });
    const url = database.url(APP_ROLE);
    const before = Date.now();
    await database.drop();
    expect(Date.now() - before).toBeLessThan(DROP_WAITS_MS / 2);
    expect(await exists(url)).toBe(false);
  });

  test("a connection that never closes does not stop the drop: after the wait it is ended by force, and the database is gone", async () => {
    const database = await createTestDatabase({ migrate: false });
    const url = database.url(APP_ROLE);
    const left = new pg.Client({ connectionString: url });
    let failed = false;
    left.on("error", () => {
      failed = true;
    });
    await left.connect();
    const before = Date.now();
    await database.drop();
    expect(Date.now() - before).toBeGreaterThanOrEqual(DROP_WAITS_MS);
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The server ended it: its client was told.
    expect(failed).toBe(true);
    expect(await exists(url)).toBe(false);
    await left.end().catch(() => undefined);
  });
});
