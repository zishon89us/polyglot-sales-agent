// The test harness's own promise: dropping a test database does not end
// a connection that is already on its way out.
//
// `pg.Pool.end()` is settled once the pool has let go of its clients, not
// once their connections are closed. A database dropped by force right
// after it ends those connections from the server's side, and the pool
// says so as an error nobody is listening for, which fails a whole run
// though every test passed (seen once in CI, in signin.test.ts).

import pg from "pg";
import { describe, expect, test } from "vitest";
import { APP_ROLE } from "../src/index.ts";
import { createTestDatabase, DROP_WAITS_MS } from "./harness.ts";

describe("dropping a test database", () => {
  test("a pool ended just before the drop is left to close its own connections: the server ends none of them", async () => {
    for (let round = 0; round < 4; round += 1) {
      const database = await createTestDatabase({ migrate: false });
      const pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 40 });
      const errors: unknown[] = [];
      pool.on("error", (error) => errors.push(error));
      // Forty connections, all idle when the pool is ended: with fewer, this machine closed them
      // before the drop came, and the test passed without the wait it is here to hold.
      const clients = await Promise.all(Array.from({ length: 40 }, () => pool.connect()));
      for (const client of clients) {
        client.release();
      }
      await pool.end();
      await database.drop();
      // Time for an error on a connection the server ended to arrive.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(errors).toEqual([]);
    }
  });

  test("a connection that never closes does not stop the drop: after a wait it is ended by force", async () => {
    const database = await createTestDatabase({ migrate: false });
    const left = new pg.Client({ connectionString: database.url(APP_ROLE) });
    let ended = false;
    left.on("error", () => {
      ended = true;
    });
    await left.connect();
    const before = Date.now();
    await database.drop();
    expect(Date.now() - before).toBeGreaterThanOrEqual(DROP_WAITS_MS);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(ended).toBe(true);
    await left.end().catch(() => undefined);
  });
});
